// src/domains/subscriptions/schema/subscription-plans.schema.ts
import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  jsonb,
  timestamp,
  index,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';

export type PlanFeatures = {
  maxStores: number;
  maxTeamMembers: number;
  sms: boolean;
  emailCampaigns: boolean;
  analytics: boolean;
  analyticsRetentionDays: number;
  customDomain: boolean;
  prioritySupport: boolean;
};

export const subscriptionPlans = pgTable(
  'subscription_plans',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),

    name: text('name').notNull(), // e.g. "Starter"
    description: text('description'), // shown in UI
    monthlyPriceNGN: integer('monthly_price_ngn').notNull().default(0),
    quarterlyPriceNGN: integer('quarterly_price_ngn').notNull().default(0),
    semiannualPriceNGN: integer('semiannual_price_ngn').notNull().default(0),
    annualPriceNGN: integer('annual_price_ngn').notNull().default(0),
    // Denominated per month — multiplied by the billing cycle's month count
    // at activation/renewal time (see billing-cycle.ts), so a quarterly
    // subscriber gets 3x this, annual gets 12x, etc. Do not read this
    // directly as "credits granted this cycle."
    monthlyCredits: integer('monthly_credits').notNull().default(0),

    // Feature flags — flexible jsonb so we can add features without migrations
    features: jsonb('features').$type<PlanFeatures>().notNull(),

    // Paystack plan codes — created once in Paystack dashboard
    // Paystack plans for auto-renewal, one per billing cycle, created by
    // scripts/paystack/sync-billing-plans.ts. Empty until then, and auto-renew
    // stays off for any cycle without one.
    paystackMonthlyPlanCode: text('paystack_monthly_plan_code'),
    paystackQuarterlyPlanCode: text('paystack_quarterly_plan_code'),
    paystackSemiannualPlanCode: text('paystack_semiannual_plan_code'),
    paystackAnnualPlanCode: text('paystack_annual_plan_code'),

    // Apple App Store product IDs — one per billing cycle, created once in
    // App Store Connect (e.g. "com.salescenta.app.sub.starter.monthly").
    // All four cycles get a real Apple product, unlike Paystack (which
    // only needs plan codes for monthly/annual since quarterly/semiannual
    // there are one-time transactions re-charged by the cron, not a
    // recurring "plan").
    appleMonthlyProductId: text('apple_monthly_product_id'),
    appleQuarterlyProductId: text('apple_quarterly_product_id'),
    appleSemiannualProductId: text('apple_semiannual_product_id'),
    appleAnnualProductId: text('apple_annual_product_id'),

    // Google Play base plan IDs — one per billing cycle, created once in
    // Play Console. Unlike Apple (a separate product per cycle), Google
    // models this as ONE subscription per tier holding four base plans,
    // so the product ID is shared across all four columns and only the
    // base plan ID differs. A purchase identifies as the pair, which is
    // why the base plan is stored rather than derived from the cycle:
    // Starter's is "quarterly-v2", not "quarterly", because the original
    // was created with the wrong billing period and Play does not allow
    // an ID to be edited, deleted or reused.
    googleProductId: text('google_product_id'),
    googleMonthlyBasePlanId: text('google_monthly_base_plan_id'),
    googleQuarterlyBasePlanId: text('google_quarterly_base_plan_id'),
    googleSemiannualBasePlanId: text('google_semiannual_base_plan_id'),
    googleAnnualBasePlanId: text('google_annual_base_plan_id'),

    isActive: boolean('is_active').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [
    index('subscription_plans_active_idx').on(t.isActive),
    index('subscription_plans_sort_idx').on(t.sortOrder),
  ],
);

export type SubscriptionPlan = typeof subscriptionPlans.$inferSelect;
export type NewSubscriptionPlan = typeof subscriptionPlans.$inferInsert;
