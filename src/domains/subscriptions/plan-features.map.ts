import { PlanFeatureKey } from './plan-feature-key';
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

// Minimum plan required per feature.
// Self-serve tiers (Starter/Growth/Pro) are differentiated by quota, not
// features — nearly everything ships to every self-serve tier. Only the
// handful of genuinely negotiated/infrastructure items below are reserved
// for Enterprise.
export const FEATURE_MIN_PLAN: Record<PlanFeatureKey, PlanName> = {
  analyticsBasic: 'Starter',
  orders: 'Starter',
  taxSettings: 'Starter',
  customOrders: 'Starter',
  subscriberManagement: 'Starter',
  emailCampaigns: 'Starter',
  bookings: 'Starter',
  invoicing: 'Starter',
  analyticsDeep: 'Starter',
  pos: 'Starter',
  barcodes: 'Starter',
  bundles: 'Starter',
  bulkActions: 'Starter',
  customerGroups: 'Starter',
  productReviews: 'Starter',
  revenueReports: 'Starter',
  // The reports hub itself: receivables, tax and payment reconciliation
  // are desk work for a finance team. Distinct from revenueReports,
  // which still gates the individual report pages at Starter so the
  // finance three stay reachable from the Expenses tab.
  comprehensiveReports: 'Enterprise',
  googleAnalytics: 'Starter',
  facebookPixel: 'Starter',
  sms: 'Starter',
  loyaltyProgram: 'Starter',
  paymentLinks: 'Starter',
  discountCodes: 'Starter',
  seoGeneration: 'Starter',
  abandonedCarts: 'Starter',
  blogPosts: 'Starter',
  // multiLocation is multiple warehouses within ONE store (see
  // inventory_locations.storeId — a location always belongs to exactly
  // one store), not multiple storefronts. Doesn't assume a dedicated
  // staff role the way dispatch does, so it stays Starter+ like most
  // features rather than sitting with the genuine Enterprise-only group.
  multiLocation: 'Starter',
  // Deliveries by the store's own riders (docs/deliveries/plan.md). Works
  // without Dispatches (an order fulfilled is packed), so a shop with a
  // rider or two gets it from Growth; the owner can deliver too.
  deliveries: 'Growth',
  // ── Enterprise-only ─────────────────────────────────────────
  // These assume staff/scale a self-serve merchant doesn't have: dispatch
  // splits order-taking from a warehouse-handler role, staffActivityLogs
  // is an audit trail for staff you don't have yet on a solo/small team.
  dispatch: ENTERPRISE_PLAN_NAME,
  staffActivityLogs: ENTERPRISE_PLAN_NAME,
  customDomain: ENTERPRISE_PLAN_NAME,
  webhooks: ENTERPRISE_PLAN_NAME,
  zohoIntegration: ENTERPRISE_PLAN_NAME,
};

export function planHasFeature(
  planName: string,
  feature: PlanFeatureKey,
): boolean {
  const userRank = PLAN_RANK[planName as PlanName] ?? 0;
  const requiredRank = PLAN_RANK[FEATURE_MIN_PLAN[feature]];
  return userRank >= requiredRank;
}
