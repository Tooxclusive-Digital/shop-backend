import {
  pgTable,
  uuid,
  text,
  timestamp,
  boolean,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { companies } from '../../companies/companies.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { stores } from '../../commerce/stores/stores.schema';

export const googleCalendarConnections = pgTable(
  'google_calendar_connections',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    // OAuth credentials
    refreshToken: text('refresh_token').notNull(),
    accessToken: text('access_token'), // optional, short lived
    accessTokenExpiresAt: timestamp('access_token_expires_at', {
      mode: 'date',
    }),

    // Google account info
    googleAccountEmail: text('google_account_email'),

    // Which calendar events get pushed to — v1 always "primary"; kept as
    // its own column so a specific calendar can be targeted later without
    // a schema change.
    googleCalendarId: text('google_calendar_id').notNull().default('primary'),

    // Connection state
    isActive: boolean('is_active').notNull().default(true),
    lastSyncedAt: timestamp('last_synced_at', { mode: 'date' }),
    lastError: text('last_error'),

    connectedAt: timestamp('connected_at', { mode: 'date' })
      .notNull()
      .defaultNow(),

    disconnectedAt: timestamp('disconnected_at', { mode: 'date' }),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_google_calendar_connections_company_store').on(
      table.companyId,
      table.storeId,
    ),

    // One connection per store — v1 assumes a single shared calendar per
    // store, matching the existing "one resource per store" assumption
    // elsewhere in the booking schema.
    uniqueIndex('uq_google_calendar_connections_store').on(table.storeId),
  ],
);
