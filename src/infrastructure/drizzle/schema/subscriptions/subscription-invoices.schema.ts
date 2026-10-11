// src/domains/subscriptions/schema/subscription-invoices.schema.ts
import {
  pgTable,
  uuid,
  integer,
  text,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companySubscriptions } from './company-subscriptions.schema';
import { creditTopupRequests } from './credit-topup-requests.schema';
import { companies } from '../companies/companies.schema';
import {
  subscriptionInvoiceStatusEnum,
  subscriptionInvoiceTypeEnum,
} from '../enum.schema';

export const subscriptionInvoices = pgTable(
  'subscription_invoices',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    // One of these will be set depending on type
    subscriptionId: uuid('subscription_id').references(
      () => companySubscriptions.id,
      { onDelete: 'set null' },
    ),
    topupRequestId: uuid('topup_request_id').references(
      () => creditTopupRequests.id,
      { onDelete: 'set null' },
    ),

    type: subscriptionInvoiceTypeEnum('type').notNull(),
    status: subscriptionInvoiceStatusEnum('status').notNull(),

    amountNGN: integer('amount_ngn').notNull(),
    paystackReference: text('paystack_reference'),
    appleTransactionId: text('apple_transaction_id'),
    // orderId, not purchaseToken — Google issues a distinct orderId per
    // transaction (initial purchase, each renewal), while purchaseToken
    // stays fixed for the life of the subscription. Mirrors
    // appleTransactionId's role here, not appleOriginalTransactionId's.
    googleOrderId: text('google_order_id'),

    /**
     * Human-facing invoice number, e.g. SC-2026-0007.
     *
     * Allocated once at issue and never recomputed. Deriving it from the
     * id gave something that reads as a hash and, more importantly, has
     * no sequence — a finance team cannot tell whether an invoice is
     * missing, which is half of what a number is for.
     *
     * Nullable so existing rows survive the migration until backfilled.
     */
    number: text('number'),

    paidAt: timestamp('paid_at', { withTimezone: true }),

    /**
     * The service period this invoice covers, and when it falls due.
     *
     * Stored rather than derived: an invoice issued before payment has no
     * paidAt to infer from, and reading the period off the subscription
     * gives every historical invoice today's dates.
     */
    periodStart: timestamp('period_start', { withTimezone: true }),
    periodEnd: timestamp('period_end', { withTimezone: true }),
    dueAt: timestamp('due_at', { withTimezone: true }),
  },
  (t) => [
    index('subscription_invoices_company_idx').on(t.companyId),
    index('subscription_invoices_type_idx').on(t.type),
    index('subscription_invoices_status_idx').on(t.status),
    index('subscription_invoices_sub_idx').on(t.subscriptionId),
    index('subscription_invoices_topup_idx').on(t.topupRequestId),
    // Idempotency gate: one confirmed payment per Paystack reference —
    // confirm() inserts here first (ON CONFLICT DO NOTHING) and only
    // credits/activates when the insert wins, so a webhook + client-verify
    // race can never double-credit. NULLs (manual invoices) are exempt.
    uniqueIndex('subscription_invoices_paystack_ref_unique').on(
      t.paystackReference,
    ),
    // Same idempotency gate, mirrored for Apple — confirmPurchase() and
    // the App Store Server Notifications webhook can both observe the
    // same transaction; only the first insert wins.
    uniqueIndex('subscription_invoices_apple_txn_unique').on(
      t.appleTransactionId,
    ),
    // Same idempotency gate, mirrored for Google — confirmPurchase() and
    // the Real-time Developer Notifications webhook can both observe the
    // same order; only the first insert wins.
    uniqueIndex('subscription_invoices_google_order_unique').on(
      t.googleOrderId,
    ),
  ],
);

export type SubscriptionInvoice = typeof subscriptionInvoices.$inferSelect;
export type NewSubscriptionInvoice = typeof subscriptionInvoices.$inferInsert;
