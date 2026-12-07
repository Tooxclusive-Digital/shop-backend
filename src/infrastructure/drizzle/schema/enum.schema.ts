import { pgEnum } from 'drizzle-orm/pg-core';

export const companyRoleEnum = pgEnum('company_role_enum', [
  'owner',
  'manager',
  'staff',
  'support',
  'sales',
  'marketing',
  'warehouse_staff',
  'inventory_manager',
  'accountant',
]);

export const customerTypeEnum = pgEnum('customer_type', [
  'individual',
  'business',
]);

export const productStatusEnum = pgEnum('product_status', [
  'draft',
  'active',
  'archived',
]);

export const productTypeEnum = pgEnum('product_type', [
  'simple',
  'variable',
  'bundle',
]);

export const productLinkTypeEnum = pgEnum('product_link_type', [
  'related',
  'upsell',
  'cross_sell',
  'accessory',
]);

// Where a product is allowed to sell — a product with no row in
// product_channels for a given channel is NOT sellable/visible there.
// New products get all current channels seeded on create so existing
// behavior (active = sellable everywhere) doesn't silently change.
export const salesChannelEnum = pgEnum('sales_channel', ['storefront', 'pos']);

export const invoiceStatusEnum = pgEnum('invoice_status', [
  'draft',
  'issued',
  'partially_paid',
  'paid',
  'void',
]);

export const invoiceTypeEnum = pgEnum('invoice_type', [
  'invoice',
  'credit_note',
]);

export const paymentMethodEnum = pgEnum('payment_method', [
  'bank_transfer',
  'pos',
  'cash',
  'manual',
  'gateway',
  'card_manual',
  'other',
  // Paid with the customer's store credit: not money coming in, so cash
  // reports leave it out (docs/store-credit/plan.md).
  'store_credit',
  // Paid with items the customer returned, on an exchange's replacement
  // order (its credit note, when the original was invoiced). Not money
  // coming in either.
  'exchange_credit',
]);

export const paymentStatusEnum = pgEnum('payment_status', [
  'pending',
  'succeeded',
  'reversed',
]);

export const allocationStatusEnum = pgEnum('allocation_status', [
  'applied',
  'reversed',
]);

export const campaignTemplateTypeEnum = pgEnum('campaign_template_type', [
  'new_arrival',
  'promotion',
  'newsletter',
]);

export const campaignStatusEnum = pgEnum('campaign_status', [
  'draft',
  'scheduled',
  'sending',
  'sent',
  'failed',
]);

export const campaignAudienceTypeEnum = pgEnum('campaign_audience_type', [
  'all',
  'customers',
  'subscribers',
]);

export const campaignEventTypeEnum = pgEnum('campaign_event_type', [
  'sent',
  'opened',
  'clicked',
  'unsubscribed',
  'bounced',
  'complained',
]);

export const creditChannelEnum = pgEnum('credit_channel', [
  'email',
  'sms',
  'api',
  'ai',
]);

export const creditTransactionTypeEnum = pgEnum('credit_transaction_type', [
  'topup',
  'send',
  'refund',
  'adjustment',
]);

// ── Subscriptions ─────────────────────────────────────────────
export const subscriptionStatusEnum = pgEnum('subscription_status', [
  'trialing',
  'active',
  'past_due',
  'cancelled',
  'expired',
]);

export const billingCycleEnum = pgEnum('billing_cycle', [
  'monthly',
  'quarterly',
  'semiannual',
  'annual',
]);

// Which rail owns a subscription's billing lifecycle. Determines whether
// cron/renewal code should call Paystack's API, or defer to Apple's or
// Google's own auto-renewal — never inferred from which fields happen to
// be populated.
export const billingProviderEnum = pgEnum('billing_provider', [
  'paystack',
  'apple',
  'google',
]);

export const topupStatusEnum = pgEnum('topup_status', [
  'pending',
  'paid',
  'failed',
  'refunded',
]);

export const subscriptionInvoiceTypeEnum = pgEnum('subscription_invoice_type', [
  'subscription',
  'credit_topup',
]);

export const subscriptionInvoiceStatusEnum = pgEnum(
  'subscription_invoice_status',
  // 'open' is an invoice issued ahead of payment — the state a finance
  // team needs to raise a purchase order against. Without it every row
  // had to be written 'paid', so the table could only ever record
  // history and never state what was owed.
  ['open', 'paid', 'failed', 'refunded'],
);

// ── Follow-ups (sales pipeline) ───────────────────────────────

// What a stage means, whatever the merchant calls it. Reports, reminders
// and the follow-up rule all read this, never the stage's name.
export const pipelineStageTypeEnum = pgEnum('pipeline_stage_type', [
  'open',
  'on_hold',
  'won',
  'lost',
]);

// The SalesCenta event that moves a deal into the stage by itself.
export const pipelineStageTriggerEnum = pgEnum('pipeline_stage_trigger', [
  'quote_sent',
  'quote_converted',
  'deposit_paid',
  'invoice_paid',
  'order_fulfilled',
]);

export const dealSourceEnum = pgEnum('deal_source', [
  'website',
  'instagram',
  'whatsapp',
  'referral',
  'exhibition',
  'returning',
  'walk_in',
  'other',
]);

export const dealOnHoldReasonEnum = pgEnum('deal_on_hold_reason', [
  'price',
  'approval',
  'sample',
  'not_ready',
  'has_stock',
  'other',
]);

export const dealLostReasonEnum = pgEnum('deal_lost_reason', [
  'price',
  'competitor',
  'no_budget',
  'no_response',
  'bought_elsewhere',
  'deadline',
  'cancelled',
  'other',
]);

export const dealActivityTypeEnum = pgEnum('deal_activity_type', [
  'created',
  'note',
  'call',
  'whatsapp',
  'instagram',
  'email',
  'visit',
  'stage_change',
  'field_change',
  'follow_up',
]);

// ── Types ─────────────────────────────────────────────────────
export type PipelineStageType =
  (typeof pipelineStageTypeEnum.enumValues)[number];
export type PipelineStageTrigger =
  (typeof pipelineStageTriggerEnum.enumValues)[number];
export type DealSource = (typeof dealSourceEnum.enumValues)[number];
export type DealOnHoldReason = (typeof dealOnHoldReasonEnum.enumValues)[number];
export type DealLostReason = (typeof dealLostReasonEnum.enumValues)[number];
export type DealActivityType = (typeof dealActivityTypeEnum.enumValues)[number];
export type ProductLinkType = (typeof productLinkTypeEnum.enumValues)[number];
export type ProductType = (typeof productTypeEnum.enumValues)[number];
export type ProductStatus = (typeof productStatusEnum.enumValues)[number];
export type CompanyRoleName = (typeof companyRoleEnum.enumValues)[number];
export type SubscriptionStatus =
  (typeof subscriptionStatusEnum.enumValues)[number];
export type BillingCycle = (typeof billingCycleEnum.enumValues)[number];
export type BillingProvider = (typeof billingProviderEnum.enumValues)[number];
export type TopupStatus = (typeof topupStatusEnum.enumValues)[number];
export type SubscriptionInvoiceType =
  (typeof subscriptionInvoiceTypeEnum.enumValues)[number];
export type SubscriptionInvoiceStatus =
  (typeof subscriptionInvoiceStatusEnum.enumValues)[number];
