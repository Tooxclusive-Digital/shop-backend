import {
  pgTable,
  uuid,
  text,
  timestamp,
  jsonb,
  bigint,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { paymentMethodEnum, paymentStatusEnum } from '../../enum.schema';
import { companies } from '../../companies/companies.schema';
import { orders } from '../../commerce/orders/orders.schema';
import { invoices } from '../invoice/invoices.schema';
import { stores } from '../../commerce/stores/stores.schema';
import { bankAccounts } from '../bank-accounts.schema';

export const payments = pgTable(
  'payments',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    storeId: uuid('store_id').references(() => stores.id, {
      onDelete: 'cascade',
    }),

    // where this payment is intended to go (optional pointers)
    orderId: uuid('order_id').references(() => orders.id, {
      onDelete: 'set null',
    }),
    invoiceId: uuid('invoice_id').references(() => invoices.id, {
      onDelete: 'set null',
    }),

    method: paymentMethodEnum('method').notNull(),
    status: paymentStatusEnum('status').notNull().default('pending'),

    currency: text('currency').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),

    reference: text('reference'), // bank narration / POS slip / internal ref

    /**
     * The merchant's account the money went into, so each bank's takings
     * can be matched against its statement. Set when the payment is
     * recorded: picked by staff, or the store's default for the method
     * (card: the POS machine's account; transfer: the checkout account).
     * Null for gateway payments (they settle through Paystack), cash and
     * store credit, and for payments recorded before this existed.
     */
    bankAccountId: uuid('bank_account_id').references(() => bankAccounts.id, {
      onDelete: 'set null',
    }),

    /**
     * Split accounting, for gateway payments that settle via a Paystack
     * subaccount.
     *
     * amountMinor is what the customer paid. These record where it went:
     * our cut, the gateway's cut, and what actually reached the merchant.
     * Without them the split lives only in the provider's dashboard, which
     * makes platform revenue, reconciliation, and "what am I owed back on
     * this refund?" unanswerable from our own data.
     *
     * Null for every non-split payment (bank transfer, cash, and gateways
     * on a merchant's own API keys, where none of the money is ours).
     */
    platformFeeMinor: bigint('platform_fee_minor', { mode: 'number' }),
    gatewayFeeMinor: bigint('gateway_fee_minor', { mode: 'number' }),
    merchantSettledMinor: bigint('merchant_settled_minor', { mode: 'number' }),
    /**
     * Which credential model created this payment — 'subaccount' or
     * 'merchant_key'. Recorded rather than inferred from the store's current
     * plan, because a merchant who changes plan mid-flight must still have
     * this transaction resolved the way it was actually made.
     */
    settlementModel: text('settlement_model'),

    provider: text('provider'), // "paystack"
    providerRef: text('provider_ref'), // ✅ NEW: gateway transaction reference (idempotency)
    providerEventId: text('provider_event_id'), // webhook event id (secondary idempotency)

    receivedAt: timestamp('received_at', { withTimezone: true }),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),

    createdByUserId: uuid('created_by_user_id'),
    confirmedByUserId: uuid('confirmed_by_user_id'),

    meta: jsonb('meta'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('payments_company_invoice_idx').on(t.companyId, t.invoiceId),
    index('payments_company_order_idx').on(t.companyId, t.orderId),
    index('payments_company_reference_idx').on(t.companyId, t.reference),
    index('payments_company_bank_account_idx').on(
      t.companyId,
      t.bankAccountId,
    ),

    index('payments_company_provider_event_idx').on(
      t.companyId,
      t.provider,
      t.providerEventId,
    ),

    // ✅ idempotency: gateway reference must be unique per company+provider
    uniqueIndex('payments_company_provider_ref_uq').on(
      t.companyId,
      t.provider,
      t.providerRef,
    ),

    // ✅ optional: webhook event id uniqueness too (if you use it)
    uniqueIndex('payments_company_provider_event_uq').on(
      t.companyId,
      t.provider,
      t.providerEventId,
    ),

    // latest-payments / reporting queries filter+sort by createdAt within
    // a company — without this it's a full-table scan that grows with
    // the requested date range
    index('payments_company_created_idx').on(t.companyId, t.createdAt),
  ],
);
