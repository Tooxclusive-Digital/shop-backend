import {
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';

export const loyaltyLedger = pgTable(
  'loyalty_ledger',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),
    companyId: uuid('company_id').notNull(),
    customerId: uuid('customer_id').notNull(),
    // Positive = credit, negative = debit
    points: integer('points').notNull(),
    type: text('type').notNull().$type<'earn' | 'redeem' | 'adjust'>(),
    referenceId: uuid('reference_id'),
    referenceType: text('reference_type').$type<'order' | 'manual'>(),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  },
  (t) => [
    index('loyalty_ledger_customer_idx').on(
      t.companyId,
      t.customerId,
      t.createdAt,
    ),
    // Unique constraint prevents double-crediting the same order
    index('loyalty_ledger_order_earn_idx').on(
      t.companyId,
      t.referenceId,
      t.type,
    ),
  ],
);

export type LoyaltyLedgerEntry = typeof loyaltyLedger.$inferSelect;
export type NewLoyaltyLedgerEntry = typeof loyaltyLedger.$inferInsert;
