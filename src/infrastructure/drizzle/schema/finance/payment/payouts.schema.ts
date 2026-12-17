import {
  pgTable,
  text,
  uuid,
  varchar,
  bigint,
  integer,
  jsonb,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { companies } from '../../companies/companies.schema';
import { payments } from './payments.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';

/**
 * Money paid out to a merchant. Two kinds, told apart by `provider`:
 *
 * - `paystack`: a Paystack settlement paid to the merchant's subaccount,
 *   copied in by the payouts sync (PaystackPayoutsSyncService) twice a day.
 *   The payouts pages read only these; they never call Paystack.
 * - `wallet`: SalesCenta paying the merchant what it owes them for sales it
 *   made as the seller (merchant_wallet_entries), sent as a Paystack
 *   Transfer from SalesCenta's balance once approved (WalletPayoutsService).
 *   The Paystack-settlement columns are null for these.
 *
 * Paystack's own total_processed / total_fees cover the whole settlement
 * batch (every merchant and SalesCenta), so sales and fees here are added up
 * from the merchant's own transactions in it. paidOutMinor is Paystack's:
 * what actually reached their bank.
 */
export const payouts = pgTable(
  'payouts',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    provider: varchar('provider', { length: 16 }).notNull(),
    /** Paystack's settlement id; the payouts pages use it as the payout's id.
     *  Null for a wallet payout. */
    providerPayoutId: bigint('provider_payout_id', { mode: 'number' }),
    /** Null for a wallet payout. */
    subaccountCode: varchar('subaccount_code', { length: 64 }),

    /**
     * Paystack's settlement status: success, processing, pending, failed.
     * A wallet payout: pending_approval, then processing once its transfer
     * is sent, then success or failed.
     */
    status: varchar('status', { length: 16 }).notNull(),
    currency: varchar('currency', { length: 8 }).notNull(),
    settlementDate: timestamp('settlement_date', { withTimezone: true }),

    paidOutMinor: bigint('paid_out_minor', { mode: 'number' }).notNull(),
    salesMinor: bigint('sales_minor', { mode: 'number' }).notNull(),
    paystackFeeMinor: bigint('paystack_fee_minor', {
      mode: 'number',
    }).notNull(),
    platformFeeMinor: bigint('platform_fee_minor', {
      mode: 'number',
    }).notNull(),
    deductionsMinor: bigint('deductions_minor', { mode: 'number' }),
    itemCount: integer('item_count').notNull(),
    /**
     * Paid out minus the merchant's share of the transactions we matched.
     * Zero when the payout adds up; anything else (a deduction, a refund,
     * a transaction we couldn't attribute) is worth a look.
     */
    unmatchedMinor: bigint('unmatched_minor', { mode: 'number' }).notNull(),

    /** Paystack's settlement object as last fetched, for investigating a payout. */
    raw: jsonb('raw'),

    // --- Wallet payouts only --------------------------------------------
    /** Our transfer reference (unique per Paystack account), set when the run is created. */
    transferReference: varchar('transfer_reference', { length: 64 }),
    /** Paystack's transfer and recipient codes, once sent. */
    transferCode: varchar('transfer_code', { length: 64 }),
    recipientCode: varchar('recipient_code', { length: 64 }),
    /** Who approved it in the support app, and when. */
    approvedBy: text('approved_by'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    failureReason: text('failure_reason'),

    syncedAt: timestamp('synced_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('payouts_provider_payout_uq').on(
      t.provider,
      t.providerPayoutId,
    ),
    index('payouts_company_date_idx').on(t.companyId, t.settlementDate),
    uniqueIndex('payouts_transfer_reference_uq').on(t.transferReference),
  ],
);

/**
 * The merchant's transactions inside a payout. A payment is awaiting payout
 * until it appears here under a payout whose status is success.
 */
export const payoutItems = pgTable(
  'payout_items',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    payoutId: uuid('payout_id')
      .notNull()
      .references(() => payouts.id, { onDelete: 'cascade' }),

    /** Our payment with this reference, when there is one. */
    paymentId: uuid('payment_id').references(() => payments.id, {
      onDelete: 'set null',
    }),

    reference: varchar('reference', { length: 128 }).notNull(),
    channel: varchar('channel', { length: 32 }),
    paidAt: timestamp('paid_at', { withTimezone: true }),

    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    paystackFeeMinor: bigint('paystack_fee_minor', { mode: 'number' }),
    platformFeeMinor: bigint('platform_fee_minor', { mode: 'number' }),
    merchantMinor: bigint('merchant_minor', { mode: 'number' }),

    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('payout_items_payout_ref_uq').on(t.payoutId, t.reference),
    index('payout_items_company_ref_idx').on(t.companyId, t.reference),
    index('payout_items_payment_idx').on(t.paymentId),
  ],
);
