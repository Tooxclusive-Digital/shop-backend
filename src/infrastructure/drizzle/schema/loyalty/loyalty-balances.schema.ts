import {
  index,
  integer,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';

// Materialised balance — updated atomically alongside every ledger write.
// Gives O(1) balance lookups without scanning the full ledger.
export const loyaltyBalances = pgTable(
  'loyalty_balances',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),
    companyId: uuid('company_id').notNull(),
    customerId: uuid('customer_id').notNull(),
    points: integer('points').notNull().default(0),
    lifetimeEarned: integer('lifetime_earned').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
  },
  (t) => [
    uniqueIndex('loyalty_balances_customer_unique').on(
      t.companyId,
      t.customerId,
    ),
    index('loyalty_balances_company_idx').on(t.companyId),
  ],
);

export type LoyaltyBalance = typeof loyaltyBalances.$inferSelect;
export type NewLoyaltyBalance = typeof loyaltyBalances.$inferInsert;
