import {
  pgTable,
  uuid,
  varchar,
  numeric,
  integer,
  boolean,
  text,
  jsonb,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../../companies/companies.schema';
import { stores } from '../stores/stores.schema';

export const discountCodes = pgTable(
  'discount_codes',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    code: varchar('code', { length: 64 }).notNull(),
    description: text('description'),

    // 'percentage' | 'fixed' | 'free_shipping'
    type: varchar('type', { length: 16 }).notNull(),
    value: numeric('value', { precision: 12, scale: 2 }),
    currency: varchar('currency', { length: 10 }).notNull().default('NGN'),

    minimumPurchaseAmount: numeric('minimum_purchase_amount', {
      precision: 12,
      scale: 2,
    }),
    maxDiscountAmount: numeric('max_discount_amount', {
      precision: 12,
      scale: 2,
    }),

    usageLimitTotal: integer('usage_limit_total'),
    usageLimitPerCustomer: integer('usage_limit_per_customer')
      .notNull()
      .default(1),
    timesRedeemed: integer('times_redeemed').notNull().default(0),

    // 'all' | 'first_time_customer'
    eligibility: varchar('eligibility', { length: 32 })
      .notNull()
      .default('all'),

    startsAt: timestamp('starts_at', { withTimezone: true }),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    isActive: boolean('is_active').notNull().default(true),

    metadata: jsonb('metadata').$type<Record<string, any>>(),

    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    index('discount_codes_company_idx').on(t.companyId),
    index('discount_codes_store_idx').on(t.storeId),
    uniqueIndex('discount_codes_store_code_unique').on(t.storeId, t.code),
    index('discount_codes_active_dates_idx').on(
      t.storeId,
      t.isActive,
      t.startsAt,
      t.endsAt,
    ),
  ],
);

export type DiscountCode = typeof discountCodes.$inferSelect;
export type NewDiscountCode = typeof discountCodes.$inferInsert;
