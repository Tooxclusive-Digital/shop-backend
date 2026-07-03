import {
  boolean,
  index,
  integer,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../companies/companies.schema';

export const loyaltySettings = pgTable(
  'loyalty_settings',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull().default(true),
    // Earn: earnRate points per earnAmount of currency (major units)
    // e.g. earnRate=1, earnAmount=100 → earn 1 point per ₦100 spent
    earnRate: integer('earn_rate').notNull().default(1),
    earnAmount: integer('earn_amount').notNull().default(100),
    // Redeem: 1 point = pointValueMinor kobo
    // e.g. pointValueMinor=1000 → 1 point = ₦10
    pointValueMinor: integer('point_value_minor').notNull().default(1000),
    minRedemptionPoints: integer('min_redemption_points').notNull().default(50),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
  },
  (t) => [uniqueIndex('loyalty_settings_company_unique').on(t.companyId)],
);

export type LoyaltySettings = typeof loyaltySettings.$inferSelect;
export type NewLoyaltySettings = typeof loyaltySettings.$inferInsert;
