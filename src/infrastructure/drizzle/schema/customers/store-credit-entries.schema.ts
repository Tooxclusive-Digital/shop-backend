import {
  bigint,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../companies/companies.schema';
import { customers } from './customers.schema';

/**
 * Why a store credit entry was written. Issued kinds are positive, spent
 * and taken-away kinds negative (docs/store-credit/plan.md).
 */
export const STORE_CREDIT_KINDS = [
  // Issued
  'return', // a return settled as store credit
  'dropped_item', // an item dropped from a paid order
  'order_reduced', // a part-paid order cut below what was paid
  'overpaid', // a payment for more than was owed
  'money_received', // added by hand, with the money recorded as a payment
  'manual', // added or taken away by hand, no money (goodwill, a fix)
  // Used up
  'spent', // paid for an order with it
  'spend_reversed', // a store-credit payment undone, so it comes back
  'expired',
] as const;
export type StoreCreditKind = (typeof STORE_CREDIT_KINDS)[number];

/**
 * A customer's store credit, one row per change and never edited. The
 * balance is the sum of a customer's rows; customers.store_credit_minor
 * caches it, updated in the same transaction as each row, with the
 * customer's row locked so two tills can't spend the same credit.
 *
 * Customers are per store, so credit is too: it's spent only in the store
 * whose customer holds it.
 */
export const storeCreditEntries = pgTable(
  'store_credit_entries',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id'),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),

    /** Positive when issued, negative when spent or taken away. */
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    currency: text('currency').notNull(),

    kind: text('kind').$type<StoreCreditKind>().notNull(),

    // Whichever apply. No foreign keys: the history outlives what it
    // points at (a deleted order, a removed payment).
    orderId: uuid('order_id'),
    returnId: uuid('return_id'),
    paymentId: uuid('payment_id'),

    note: text('note'),
    createdByUserId: uuid('created_by_user_id'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('store_credit_entries_customer_idx').on(
      t.companyId,
      t.customerId,
      t.createdAt,
    ),
    index('store_credit_entries_order_idx').on(t.companyId, t.orderId),
    index('store_credit_entries_payment_idx').on(t.paymentId),
  ],
);
