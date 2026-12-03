// user-locations.service.ts
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companyRolePermissions,
  inventoryLocations,
  permissions,
  stores,
  userLocations,
  userStoreAccess,
  users,
} from 'src/infrastructure/drizzle/schema';
import { UserStoreAccessService } from './user-store-access.service';

/** Acts at every location without being assigned (owner and manager by
 * default). See docs/location-access/plan.md. */
export const ALL_LOCATIONS_PERMISSION = 'locations.all';

export type PersonLocation = {
  id: string;
  name: string;
  type: string;
  storeId: string;
  storeName: string;
  isHome: boolean;
  /** Can be "Working at": false for a warehouse in a store where the
   * person has a shop. It stays theirs for stock work. */
  workHere?: boolean;
};

export type MyLocations = {
  /** The role has locations.all: every location in the person's stores. */
  allLocations: boolean;
  locations: PersonLocation[];
  /** Where they're working now: their saved choice, else home, else the
   * store's default location, else the first. Null with no locations. */
  currentLocationId: string | null;
};

type Person = { id: string; companyId: string; permissions?: string[] };

/**
 * The locations people work at, on top of user_store_access, which stays
 * the store layer: a person only ever gets locations in stores they can
 * use, and assigning one adds its store if they didn't have it.
 */
@Injectable()
export class UserLocationsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly storeAccess: UserStoreAccessService,
  ) {}

  async getMyLocations(person: Person): Promise<MyLocations> {
    const allLocations = !!person.permissions?.includes(
      ALL_LOCATIONS_PERMISSION,
    );

    const [inMyStores, assigned, [me]] = await Promise.all([
      this.locationsInMyStores(person.id, person.companyId),
      this.db
        .select({
          locationId: userLocations.locationId,
          isHome: userLocations.isHome,
        })
        .from(userLocations)
        .where(
          and(
            eq(userLocations.userId, person.id),
            eq(userLocations.companyId, person.companyId),
          ),
        )
        .execute(),
      this.db
        .select({ currentLocationId: users.currentLocationId })
        .from(users)
        .where(eq(users.id, person.id))
        .limit(1)
        .execute(),
    ]);

    const assignedIds = new Set(assigned.map((a) => a.locationId));
    const homeId = assigned.find((a) => a.isHome)?.locationId ?? null;

    const visible = allLocations
      ? inMyStores
      : inMyStores.filter((l) => assignedIds.has(l.id));

    // Where a store has shops, people work at the shops: its warehouse
    // holds stock, ships online orders and sends transfers, but nobody
    // sells or takes orders "at the warehouse". Someone whose only place in
    // a store is its warehouse (warehouse staff) still works there.
    const storesWithShops = new Set(
      visible.filter((l) => l.type === 'retail').map((l) => l.storeId),
    );
    const canWorkAt = (l: (typeof visible)[number]) =>
      l.type === 'retail' || !storesWithShops.has(l.storeId);

    const locations = visible.map((l) => ({
      id: l.id,
      name: l.name,
      type: l.type,
      storeId: l.storeId,
      storeName: l.storeName,
      isHome: l.id === homeId,
      workHere: canWorkAt(l),
    }));

    const workable = visible.filter(canWorkAt);
    const current =
      workable.find((l) => l.id === me?.currentLocationId) ??
      workable.find((l) => l.id === homeId) ??
      workable.find((l) => l.isDefault) ??
      workable[0] ??
      null;

    return {
      allLocations,
      locations,
      currentLocationId: current?.id ?? null,
    };
  }

  async setCurrentLocation(
    person: Person,
    locationId: string,
  ): Promise<MyLocations> {
    const mine = await this.getMyLocations(person);
    const target = mine.locations.find((l) => l.id === locationId);
    if (!target) {
      throw new ForbiddenException("That isn't one of your locations.");
    }
    if (!target.workHere) {
      throw new ForbiddenException(
        'This store sells from its shops. Choose one of them.',
      );
    }

    await this.db
      .update(users)
      .set({ currentLocationId: locationId })
      .where(eq(users.id, person.id))
      .execute();

    return { ...mine, currentLocationId: locationId };
  }

  async getMemberLocations(companyId: string, userId: string) {
    await this.assertMember(companyId, userId);

    const rows = await this.db
      .select({
        id: inventoryLocations.id,
        name: inventoryLocations.name,
        type: inventoryLocations.type,
        storeId: stores.id,
        storeName: stores.name,
        isHome: userLocations.isHome,
      })
      .from(userLocations)
      .innerJoin(
        inventoryLocations,
        eq(inventoryLocations.id, userLocations.locationId),
      )
      .innerJoin(stores, eq(stores.id, inventoryLocations.storeId))
      .where(
        and(
          eq(userLocations.userId, userId),
          eq(userLocations.companyId, companyId),
        ),
      )
      .orderBy(asc(stores.name), asc(inventoryLocations.name))
      .execute();

    return {
      /** Their role has locations.all: assignments don't limit them. */
      allLocations: await this.roleHasAllLocations(userId),
      locations: rows as PersonLocation[],
      homeLocationId: rows.find((r) => r.isHome)?.id ?? null,
    };
  }

  /** Replace a team member's locations. */
  async setMemberLocations(
    companyId: string,
    userId: string,
    input: { locationIds: string[]; homeLocationId?: string | null },
    grantedBy: string,
  ) {
    await this.assertMember(companyId, userId);
    await this.assign(companyId, userId, input, grantedBy);
    return this.getMemberLocations(companyId, userId);
  }

  /**
   * Checks every location is the company's and in use, and returns their
   * stores. Used before an invite is sent and when locations are saved.
   */
  async storesOfLocations(
    companyId: string,
    locationIds: string[],
  ): Promise<string[]> {
    const ids = [...new Set(locationIds)];
    if (!ids.length) return [];

    const rows = await this.db
      .select({
        id: inventoryLocations.id,
        storeId: inventoryLocations.storeId,
      })
      .from(inventoryLocations)
      .where(
        and(
          eq(inventoryLocations.companyId, companyId),
          inArray(inventoryLocations.id, ids),
          eq(inventoryLocations.isActive, true),
          isNull(inventoryLocations.deletedAt),
        ),
      )
      .execute();

    if (rows.length !== ids.length) {
      throw new BadRequestException(
        'One or more locations were not found or are no longer in use.',
      );
    }

    return [...new Set(rows.map((r) => r.storeId))];
  }

  /**
   * Replaces a person's locations and home, and adds store access for any
   * of their stores they didn't have. Store access is never removed here:
   * the Expo app reads it, and taking a store away is its own decision.
   */
  async assign(
    companyId: string,
    userId: string,
    input: { locationIds: string[]; homeLocationId?: string | null },
    grantedBy: string,
  ) {
    const locationIds = [...new Set(input.locationIds)];
    const homeLocationId = input.homeLocationId ?? locationIds[0] ?? null;

    if (homeLocationId && !locationIds.includes(homeLocationId)) {
      throw new BadRequestException(
        'The home location must be one of the chosen locations.',
      );
    }

    const storeIds = await this.storesOfLocations(companyId, locationIds);

    await this.db.transaction(async (tx) => {
      await tx
        .delete(userLocations)
        .where(
          and(
            eq(userLocations.userId, userId),
            eq(userLocations.companyId, companyId),
          ),
        )
        .execute();

      if (locationIds.length) {
        await tx
          .insert(userLocations)
          .values(
            locationIds.map((locationId) => ({
              companyId,
              userId,
              locationId,
              isHome: locationId === homeLocationId,
            })),
          )
          .execute();
      }
    });

    await this.storeAccess.grantAccess(userId, storeIds, grantedBy);
  }

  /** Active locations in the stores the person has (user_store_access). */
  private locationsInMyStores(userId: string, companyId: string) {
    return this.db
      .select({
        id: inventoryLocations.id,
        name: inventoryLocations.name,
        type: inventoryLocations.type,
        isDefault: inventoryLocations.isDefault,
        storeId: stores.id,
        storeName: stores.name,
      })
      .from(userStoreAccess)
      .innerJoin(stores, eq(stores.id, userStoreAccess.storeId))
      .innerJoin(inventoryLocations, eq(inventoryLocations.storeId, stores.id))
      .where(
        and(
          eq(userStoreAccess.userId, userId),
          eq(userStoreAccess.isActive, true),
          eq(stores.companyId, companyId),
          eq(inventoryLocations.isActive, true),
          isNull(inventoryLocations.deletedAt),
        ),
      )
      .orderBy(asc(stores.name), asc(inventoryLocations.name))
      .execute();
  }

  private async roleHasAllLocations(userId: string) {
    const [row] = await this.db
      .select({ id: permissions.id })
      .from(users)
      .innerJoin(
        companyRolePermissions,
        eq(companyRolePermissions.companyRoleId, users.companyRoleId),
      )
      .innerJoin(
        permissions,
        eq(permissions.id, companyRolePermissions.permissionId),
      )
      .where(
        and(
          eq(users.id, userId),
          eq(permissions.key, ALL_LOCATIONS_PERMISSION),
        ),
      )
      .limit(1)
      .execute();
    return !!row;
  }

  private async assertMember(companyId: string, userId: string) {
    const [member] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.companyId, companyId)))
      .limit(1)
      .execute();
    if (!member) throw new NotFoundException('Team member not found');
  }
}
