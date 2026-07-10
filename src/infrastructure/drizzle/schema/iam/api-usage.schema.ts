import {
  pgTable,
  uuid,
  varchar,
  integer,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { companies } from '../companies/companies.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';

/**
 * Monthly external API call counter per company — one row per company per
 * calendar month, incremented atomically on each /v1 call.
 */
export const apiUsage = pgTable(
  'api_usage',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    // Calendar month, e.g. "2026-07"
    period: varchar('period', { length: 7 }).notNull(),

    callCount: integer('call_count').notNull().default(0),

    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex('api_usage_company_period_idx').on(t.companyId, t.period)],
);
