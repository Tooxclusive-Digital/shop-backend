import { ENTERPRISE_PLAN_NAME } from 'src/domains/subscriptions/plan-tier';

/**
 * Monthly external API call ceilings per plan. A hard cap independent of
 * credits — protects a company's credit balance (shared with email/SMS)
 * from being drained by a runaway integration. Plans below Growth have no
 * API access at all (see FEATURE_MIN_PLAN.apiAccess).
 */
export const PLAN_API_MONTHLY_CALLS: Record<string, number> = {
  Growth: 1000,
  Pro: 2500,
  [ENTERPRISE_PLAN_NAME]: 5000,
};

/** Credits debited per external API call. */
export const CREDITS_PER_API_CALL = 1;
