// user-locations.schema.ts
import {
  pgTable,
  uuid,
  timestamp,
  boolean,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { users } from './users.schema';
import { companies } from '../companies/companies.schema';
import { inventoryLocations } from '../commerce/inventory/inventory-locations.schema';

/**
 * The locations a person works at, one of them their home. Sits on top of
 * user_store_access, which stays the store layer (the Expo app reads it):
 * every location here is in a store the person has access to. People
 * whose role has `locations.all` need no rows. See
 * docs/location-access/plan.md.
 */
export const userLocations = pgTable(
  'user_locations',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),

    locationId: uuid('location_id')
      .notNull()
      .references(() => inventoryLocations.id, { onDelete: 'cascade' }),

    isHome: boolean('is_home').notNull().default(false),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_user_locations_user_location').on(
      table.userId,
      table.locationId,
    ),
    // One home per person.
    uniqueIndex('uq_user_locations_home')
      .on(table.userId)
      .where(sql`${table.isHome}`),
    index('idx_user_locations_location_id').on(table.locationId),
    index('idx_user_locations_company_id').on(table.companyId),
  ],
);
