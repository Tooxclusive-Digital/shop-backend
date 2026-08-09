import { PlanFeatureKey } from '../decorator/require-plan-feature.decorator';
import { ENTERPRISE_PLAN_NAME } from 'src/domains/subscriptions/plan-tier';

type PlanName =
  | 'Free'
  | 'Starter'
  | 'Growth'
  | 'Pro'
  | typeof ENTERPRISE_PLAN_NAME;

// Enterprise plan = godfather, gets everything
const PLAN_RANK: Record<PlanName, number> = {
  Free: 0,
  Starter: 1,
  Growth: 2,
  Pro: 3,
  [ENTERPRISE_PLAN_NAME]: 99,
};

// Minimum plan required per feature
export const FEATURE_MIN_PLAN: Record<PlanFeatureKey, PlanName> = {
  // ── Free ──────────────────────────────────────────────────
  analyticsBasic: 'Free',
  orders: 'Free',
  // ── Starter ───────────────────────────────────────────────
  taxSettings: 'Starter',
  shippingZones: 'Starter',
  customOrders: 'Starter',
  subscriberManagement: 'Starter',
  emailCampaigns: 'Starter',
  dispatch: 'Starter',
  bookings: 'Starter',
  invoicing: 'Pro',
  // ── Growth ────────────────────────────────────────────────
  analyticsDeep: 'Growth',
  multiLocation: 'Growth',
  pos: 'Growth',
  barcodes: 'Growth',
  bundles: 'Growth',
  bulkActions: 'Growth',
  customerGroups: 'Growth',
  shippingIntegrations: 'Growth',
  productReviews: 'Growth',
  revenueReports: 'Growth',
  staffActivityLogs: 'Growth',
  googleAnalytics: 'Growth',
  facebookPixel: 'Growth',
  sms: 'Growth',
  // ── Growth ────────────────────────────────────────────────
  loyaltyProgram: 'Growth',
  paymentLinks: 'Growth',
  discountCodes: 'Growth',
  seoGeneration: 'Growth',
  // ── Pro ───────────────────────────────────────────────────
  abandonedCarts: 'Pro',
  customDomain: 'Pro',
  apiAccess: 'Growth',
  webhooks: 'Pro',
  zohoIntegration: 'Pro',
  blogPosts: 'Pro',
};

export function planHasFeature(
  planName: string,
  feature: PlanFeatureKey,
): boolean {
  const userRank = PLAN_RANK[planName as PlanName] ?? 0;
  const requiredRank = PLAN_RANK[FEATURE_MIN_PLAN[feature]];
  return userRank >= requiredRank;
}
