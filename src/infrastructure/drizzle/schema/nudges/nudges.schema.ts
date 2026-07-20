import {
  pgTable,
  uuid,
  varchar,
  text,
  jsonb,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../companies/companies.schema';
import { stores } from '../commerce/stores/stores.schema';

export type NudgeType =
  | 'abandoned_cart_value'
  | 'low_stock_top_seller'
  | 'dispatch_backlog'
  | 'invoice_overdue';

export const nudges = pgTable(
  'nudges',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    type: varchar('type', { length: 40 }).notNull().$type<NudgeType>(),

    severity: varchar('severity', { length: 16 })
      .notNull()
      .default('info')
      .$type<'info' | 'warning' | 'critical'>(),

    title: text('title').notNull(),
    body: text('body').notNull(),

    // Structured detail backing the nudge (e.g. cart ids, product ids,
    // order ids) so the UI can deep-link without re-querying.
    data: jsonb('data').notNull().default({}),

    // Dedup key for "don't regenerate the same insight within its period"
    // — e.g. "2026-W29". Unique with (companyId, storeId, type) so a
    // fresh run only inserts once per period unless the prior one's gone.
    periodKey: varchar('period_key', { length: 20 }).notNull(),

    dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),

    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('nudges_company_store_idx').on(t.companyId, t.storeId),
    index('nudges_company_dismissed_idx').on(t.companyId, t.dismissedAt),
    uniqueIndex('uq_nudges_company_store_type_period').on(
      t.companyId,
      t.storeId,
      t.type,
      t.periodKey,
    ),
  ],
);
