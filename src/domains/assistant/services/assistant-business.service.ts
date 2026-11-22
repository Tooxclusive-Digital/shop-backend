import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companies,
  companyRoles,
  inventoryLocations,
  productVariants,
  stores,
  userLocations,
  userStoreAccess,
  users,
} from 'src/infrastructure/drizzle/schema';

/**
 * What the AI Assistant can tell a merchant about their own business: the
 * company's profile and stores, the store's locations, and the team with
 * their roles. Read-only, scoped to the company (and store) of the turn.
 */
@Injectable()
export class AssistantBusinessService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  /** The company and its stores (Business details, Stores pages). */
  async businessProfile(companyId: string) {
    const [company] = await this.db
      .select({
        name: companies.name,
        legalName: companies.legalName,
        country: companies.country,
        vatNumber: companies.vatNumber,
        currency: companies.defaultCurrency,
        timezone: companies.timezone,
        locale: companies.defaultLocale,
        industry: companies.industry,
        companySize: companies.companySize,
        createdAt: companies.createdAt,
      })
      .from(companies)
      .where(eq(companies.id, companyId))
      .limit(1)
      .execute();

    const storeRows = await this.db
      .select({
        name: stores.name,
        currency: stores.defaultCurrency,
        email: stores.storeEmail,
        active: stores.isActive,
        bookingsEnabled: stores.bookingsEnabled,
        createdAt: stores.createdAt,
      })
      .from(stores)
      .where(and(eq(stores.companyId, companyId), isNull(stores.deletedAt)))
      .orderBy(asc(stores.createdAt))
      .execute();

    return { company: company ?? null, stores: storeRows };
  }

  /** The store's locations: shops, warehouses and the rest (Locations page). */
  async locations(companyId: string, storeId: string) {
    return this.db
      .select({
        name: inventoryLocations.name,
        code: inventoryLocations.code,
        type: inventoryLocations.type,
        isDefault: inventoryLocations.isDefault,
        shipsOnlineOrders: inventoryLocations.fulfillsOnlineOrders,
        active: inventoryLocations.isActive,
        addressLine1: inventoryLocations.addressLine1,
        city: inventoryLocations.city,
        region: inventoryLocations.region,
        country: inventoryLocations.country,
      })
      .from(inventoryLocations)
      .where(
        and(
          eq(inventoryLocations.companyId, companyId),
          eq(inventoryLocations.storeId, storeId),
          isNull(inventoryLocations.deletedAt),
        ),
      )
      .orderBy(desc(inventoryLocations.isDefault), asc(inventoryLocations.name))
      .execute();
  }

  /** A location of this store by name (case-insensitive), for filters. */
  /**
   * The variants of these products (in this company), so the assistant can
   * pick "Queen" or "S / Green" by its id: the product list gives only the
   * product.
   */
  async variantsOf(companyId: string, productIds: string[]) {
    if (!productIds.length) return [];
    return this.db
      .select({
        productId: productVariants.productId,
        variantId: productVariants.id,
        title: productVariants.title,
        sku: productVariants.sku,
        price: productVariants.regularPrice,
        salePrice: productVariants.salePrice,
      })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.companyId, companyId),
          inArray(productVariants.productId, productIds),
          isNull(productVariants.deletedAt),
        ),
      )
      .orderBy(asc(productVariants.createdAt))
      .execute();
  }

  /** The store's active locations that hold stock, default first. */
  async stockLocations(
    companyId: string,
    storeId: string,
  ): Promise<{ id: string; name: string }[]> {
    return this.db
      .select({ id: inventoryLocations.id, name: inventoryLocations.name })
      .from(inventoryLocations)
      .where(
        and(
          eq(inventoryLocations.companyId, companyId),
          eq(inventoryLocations.storeId, storeId),
          eq(inventoryLocations.isActive, true),
          isNull(inventoryLocations.deletedAt),
        ),
      )
      .orderBy(desc(inventoryLocations.isDefault), asc(inventoryLocations.name))
      .execute();
  }

  async locationIdByName(
    companyId: string,
    storeId: string,
    name: string,
  ): Promise<string | undefined> {
    const rows = await this.db
      .select({ id: inventoryLocations.id, name: inventoryLocations.name })
      .from(inventoryLocations)
      .where(
        and(
          eq(inventoryLocations.companyId, companyId),
          eq(inventoryLocations.storeId, storeId),
          isNull(inventoryLocations.deletedAt),
        ),
      )
      .execute();
    const wanted = name.trim().toLowerCase();
    return (
      rows.find((r) => r.name.toLowerCase() === wanted) ??
      rows.find((r) => r.name.toLowerCase().includes(wanted))
    )?.id;
  }

  /**
   * Everyone on the team, with their role, the stores they can open and the
   * locations they work at (home first). Removed people are included and
   * marked inactive, so "who left" can be answered too.
   */
  async teamMembers(companyId: string) {
    const people = await this.db
      .select({
        id: users.id,
        firstName: users.firstName,
        lastName: users.lastName,
        email: users.email,
        role: companyRoles.name,
        active: users.isActive,
        lastLogin: users.lastLogin,
      })
      .from(users)
      .innerJoin(companyRoles, eq(users.companyRoleId, companyRoles.id))
      .where(eq(users.companyId, companyId))
      .orderBy(desc(users.isActive), asc(users.firstName))
      .execute();
    if (!people.length) return [];

    const ids = people.map((p) => p.id);
    const [storeAccess, locationAccess] = await Promise.all([
      this.db
        .select({ userId: userStoreAccess.userId, store: stores.name })
        .from(userStoreAccess)
        .innerJoin(stores, eq(userStoreAccess.storeId, stores.id))
        .where(
          and(
            inArray(userStoreAccess.userId, ids),
            eq(stores.companyId, companyId),
          ),
        )
        .execute(),
      this.db
        .select({
          userId: userLocations.userId,
          location: inventoryLocations.name,
          isHome: userLocations.isHome,
        })
        .from(userLocations)
        .innerJoin(
          inventoryLocations,
          eq(userLocations.locationId, inventoryLocations.id),
        )
        .where(
          and(
            eq(userLocations.companyId, companyId),
            inArray(userLocations.userId, ids),
          ),
        )
        .execute(),
    ]);

    return people.map(({ id, firstName, lastName, ...person }) => ({
      name: [firstName, lastName].filter(Boolean).join(' '),
      ...person,
      stores: storeAccess.filter((a) => a.userId === id).map((a) => a.store),
      locations: locationAccess
        .filter((a) => a.userId === id)
        .sort((a, b) => Number(b.isHome) - Number(a.isHome))
        .map((a) => (a.isHome ? `${a.location} (home)` : a.location)),
    }));
  }
}
