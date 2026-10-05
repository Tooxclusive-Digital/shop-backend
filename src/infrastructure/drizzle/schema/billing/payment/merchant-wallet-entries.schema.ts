import {
  pgTable,
  uuid,
  varchar,
  bigint,
  text,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { companies } from '../../companies/companies.schema';
import { stores } from '../../commerce/stores/stores.schema';
import { orders } from '../../commerce/orders/orders.schema';
import { payments } from './payments.schema';
import { payouts } from './payouts.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';

/**
 * What SalesCenta owes a merchant for sales it made as the seller (a
 * shopper paying in another currency on SalesCenta's Stripe;
 * docs/sell-abroad/plan.md). Append-only: a balance is the sum of entries,
 * so every naira is traceable to an order, a commission, a refund or a
 * payout. Amounts are in the store's currency, signed: + owed to the
 * merchant, − owed by them.
 *
 * Lifecycle: `held` until the order has been fulfilled for 14 days (the
 * window a shopper abroad can cancel in), then `available`. A payout run
 * claims available entries (payoutId set); when its transfer succeeds they
 * become `paid`, and if it fails they're released back (payoutId cleared).
 */
export const merchantWalletEntries = pgTable(
  'merchant_wallet_entries',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id').references(() => stores.id, {
      onDelete: 'set null',
    }),

    kind: varchar('kind', { length: 24 })
      .notNull()
      .$type<
        | 'sale'
        | 'commission'
        | 'refund'
        | 'chargeback'
        | 'chargeback_reversal'
        | 'adjustment'
      >(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    currency: varchar('currency', { length: 8 }).notNull(),
    status: varchar('status', { length: 16 })
      .notNull()
      .default('held')
      .$type<'held' | 'available' | 'paid'>(),
    availableAt: timestamp('available_at', { withTimezone: true }),

    orderId: uuid('order_id').references(() => orders.id, {
      onDelete: 'set null',
    }),
    paymentId: uuid('payment_id').references(() => payments.id, {
      onDelete: 'set null',
    }),
    payoutId: uuid('payout_id').references(() => payouts.id, {
      onDelete: 'set null',
    }),
    note: text('note'),

    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // One sale and one commission per payment, however many times the
    // payment is confirmed (browser, webhook and sweep can all record it).
    uniqueIndex('merchant_wallet_entries_payment_kind_uq').on(
      t.paymentId,
      t.kind,
    ),
    index('merchant_wallet_entries_company_status_idx').on(
      t.companyId,
      t.status,
    ),
    index('merchant_wallet_entries_payout_idx').on(t.payoutId),
    index('merchant_wallet_entries_order_idx').on(t.orderId),
  ],
);
