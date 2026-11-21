import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companies,
  inventoryLocations,
  stores,
} from 'src/infrastructure/drizzle/schema';

export type AssistantPerson = { firstName: string; role: string };

/** What shop-ai is told about the business on every turn (StoreContext). */
export type AssistantStoreContext = {
  companyName: string;
  storeName: string;
  currency: string;
  timezone: string;
  today: string;
  locations: {
    name: string;
    type: string;
    isDefault: boolean;
    shipsOnline: boolean;
    city: string | null;
  }[];
  currentLocation: string | null;
  person: AssistantPerson;
  /** Whether the store takes bookings (services, staff, a Schedule). */
  takesBookings: boolean;
};

/** "Monday, 17 November 2026", in the business's own timezone. */
export function todayIn(timezone: string, now = new Date()): string {
  const format = (timeZone: string) =>
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(now);
  try {
    return format(timezone);
  } catch {
    // An unknown timezone name: fall back rather than fail the turn.
    return format('UTC');
  }
}

/**
 * Who and where, for each AI Assistant turn: the business and store names,
 * the store's currency, today's date in the business's timezone, the store's
 * active locations, the location the admin is showing, and who is asking.
 * Without it the assistant couldn't say which company or store it was in, or
 * that its figures cover every location.
 */
@Injectable()
export class AssistantContextService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  async forTurn(
    companyId: string,
    storeId: string,
    person: AssistantPerson,
    currentLocationId?: string,
  ): Promise<AssistantStoreContext> {
    const [company, store, locations] = await Promise.all([
      this.db
        .select({
          name: companies.name,
          currency: companies.defaultCurrency,
          timezone: companies.timezone,
        })
        .from(companies)
        .where(eq(companies.id, companyId))
        .limit(1)
        .execute()
        .then((rows) => rows[0]),
      this.db
        .select({
          name: stores.name,
          currency: stores.defaultCurrency,
          bookingsEnabled: stores.bookingsEnabled,
        })
        .from(stores)
        .where(and(eq(stores.id, storeId), eq(stores.companyId, companyId)))
        .limit(1)
        .execute()
        .then((rows) => rows[0]),
      this.db
        .select({
          id: inventoryLocations.id,
          name: inventoryLocations.name,
          type: inventoryLocations.type,
          isDefault: inventoryLocations.isDefault,
          shipsOnline: inventoryLocations.fulfillsOnlineOrders,
          city: inventoryLocations.city,
        })
        .from(inventoryLocations)
        .where(
          and(
            eq(inventoryLocations.companyId, companyId),
            eq(inventoryLocations.storeId, storeId),
            eq(inventoryLocations.isActive, true),
            isNull(inventoryLocations.deletedAt),
          ),
        )
        .orderBy(
          desc(inventoryLocations.isDefault),
          asc(inventoryLocations.name),
        )
        .execute(),
    ]);

    const timezone = company?.timezone || 'UTC';
    return {
      companyName: company?.name ?? '',
      storeName: store?.name ?? '',
      currency: store?.currency ?? company?.currency ?? 'NGN',
      timezone,
      today: todayIn(timezone),
      locations: locations.map(({ id: _id, ...location }) => location),
      currentLocation: currentLocationId
        ? (locations.find((l) => l.id === currentLocationId)?.name ?? null)
        : null,
      person,
      takesBookings: store?.bookingsEnabled === true,
    };
  }
}
