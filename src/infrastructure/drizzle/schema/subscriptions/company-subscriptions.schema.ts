// src/domains/subscriptions/schema/company-subscriptions.schema.ts
import {
  pgTable,
  uuid,
  text,
  timestamp,
  boolean,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { subscriptionPlans } from './subscription-plans.schema';
import { companies } from '../companies/companies.schema';
import {
  subscriptionStatusEnum,
  billingCycleEnum,
  billingProviderEnum,
} from '../enum.schema';

export const companySubscriptions = pgTable(
  'company_subscriptions',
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
      .unique() // one active sub per company
      .references(() => companies.id, { onDelete: 'cascade' }),

    planId: uuid('plan_id')
      .notNull()
      .references(() => subscriptionPlans.id),

    status: subscriptionStatusEnum('status').notNull().default('trialing'),

    billingCycle: billingCycleEnum('billing_cycle')
      .notNull()
      .default('monthly'),

    // Current billing period
    currentPeriodStart: timestamp('current_period_start', {
      withTimezone: true,
    }),
    currentPeriodEnd: timestamp('current_period_end', {
      withTimezone: true,
    }),

    // Trial
    trialEndsAt: timestamp('trial_ends_at', { withTimezone: true }),

    // Cancellation
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelReason: text('cancel_reason'),

    // Paystack references
    paystackCustomerCode: text('paystack_customer_code'),
    paystackSubscriptionCode: text('paystack_subscription_code'),
    paystackEmailToken: text('paystack_email_token'), // for managing sub via Paystack
    // The reusable card from the payment that set auto-renew up. Kept after
    // auto-renew is turned off, so it can be turned back on without paying
    // again.
    paystackAuthorizationCode: text('paystack_authorization_code'),

    // Which rail owns this row's billing lifecycle — governs whether
    // cron/renewal/cancel code should call Paystack's API or defer to
    // Apple's own auto-renewal. Never inferred from which reference
    // columns happen to be populated.
    billingProvider: billingProviderEnum('billing_provider')
      .notNull()
      .default('paystack'),

    // Apple references. originalTransactionId is the durable identifier
    // for "this subscription" — stable across renewals and in-group
    // upgrades/downgrades, and what App Store Server Notifications key
    // off. transactionId is the most recent individual transaction,
    // mirroring paystackReference's role in subscription_invoices.
    appleOriginalTransactionId: text('apple_original_transaction_id'),
    appleTransactionId: text('apple_transaction_id'),

    // Google Play references. purchaseToken is the durable identifier —
    // stable across renewals, what it takes to call
    // purchases.subscriptionsv2.get, and what Real-time Developer
    // Notifications key off (mirrors Apple's originalTransactionId).
    // orderId is the most recent individual transaction (mirrors
    // appleTransactionId / paystackReference).
    googlePurchaseToken: text('google_purchase_token'),
    googleOrderId: text('google_order_id'),

    // Per-company entitlement, independent of plan tier and storefront theme.
    // null/false = off; set explicitly per company to grant access.
    bookingsEnabled: boolean('bookings_enabled'),
  },
  (t) => [
    index('company_subscriptions_company_idx').on(t.companyId),
    index('company_subscriptions_status_idx').on(t.status),
    index('company_subscriptions_plan_idx').on(t.planId),
    index('company_subscriptions_period_end_idx').on(t.currentPeriodEnd),
    // Plain unique index, not partial — Postgres already treats multiple
    // NULLs as non-conflicting, so every Paystack-only row (NULL here)
    // coexists fine while still guaranteeing one company per Apple
    // subscription.
    uniqueIndex('company_subscriptions_apple_original_txn_uq').on(
      t.appleOriginalTransactionId,
    ),
    // Same reasoning as the Apple index above, mirrored for Google:
    // guarantees one company per Play purchaseToken while every
    // non-Google row (NULL here) coexists freely.
    uniqueIndex('company_subscriptions_google_purchase_token_uq').on(
      t.googlePurchaseToken,
    ),
    // Same again for Paystack auto-renewal: a Paystack subscription belongs
    // to one company, which is how its webhooks find the row.
    uniqueIndex('company_subscriptions_paystack_sub_code_uq').on(
      t.paystackSubscriptionCode,
    ),
  ],
);

export type CompanySubscription = typeof companySubscriptions.$inferSelect;
export type NewCompanySubscription = typeof companySubscriptions.$inferInsert;
