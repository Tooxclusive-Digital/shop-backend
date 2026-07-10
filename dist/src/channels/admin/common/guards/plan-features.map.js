"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.FEATURE_MIN_PLAN = void 0;
exports.planHasFeature = planHasFeature;
const plan_tier_1 = require("../../../../domains/subscriptions/plan-tier");
const PLAN_RANK = {
    Free: 0,
    Starter: 1,
    Growth: 2,
    Pro: 3,
    [plan_tier_1.ENTERPRISE_PLAN_NAME]: 99,
};
exports.FEATURE_MIN_PLAN = {
    analyticsBasic: 'Free',
    orders: 'Free',
    taxSettings: 'Starter',
    shippingZones: 'Starter',
    customOrders: 'Starter',
    subscriberManagement: 'Starter',
    emailCampaigns: 'Starter',
    dispatch: 'Starter',
    invoicing: 'Pro',
    quotes: 'Pro',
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
    loyaltyProgram: 'Growth',
    paymentLinks: 'Growth',
    discountCodes: 'Growth',
    seoGeneration: 'Growth',
    abandonedCarts: 'Pro',
    customDomain: 'Pro',
    apiAccess: 'Pro',
    webhooks: 'Pro',
    zohoIntegration: 'Pro',
    blogPosts: 'Pro',
};
function planHasFeature(planName, feature) {
    const userRank = PLAN_RANK[planName] ?? 0;
    const requiredRank = PLAN_RANK[exports.FEATURE_MIN_PLAN[feature]];
    return userRank >= requiredRank;
}
//# sourceMappingURL=plan-features.map.js.map