import { SetMetadata } from '@nestjs/common';

export type PlanFeatureKey =
  | 'abandonedCarts'
  | 'analyticsBasic'
  | 'analyticsDeep'
  | 'apiAccess'
  | 'bulkActions'
  | 'barcodes'
  | 'blogPosts'
  | 'bundles'
  | 'customDomain'
  | 'customOrders'
  | 'customerGroups'
  | 'dispatch'
  | 'discountCodes'
  | 'emailCampaigns'
  | 'facebookPixel'
  | 'googleAnalytics'
  | 'invoicing'
  | 'multiLocation'
  | 'orders'
  | 'pos'
  | 'productReviews'
  | 'quotes'
  | 'revenueReports'
  | 'seoGeneration'
  | 'shippingIntegrations'
  | 'shippingZones'
  | 'sms'
  | 'staffActivityLogs'
  | 'subscriberManagement'
  | 'taxSettings'
  | 'webhooks'
  | 'zohoIntegration'
  | 'loyaltyProgram'
  | 'paymentLinks';

export const PLAN_FEATURE_KEY = 'planFeature';
export const RequirePlanFeature = (feature: PlanFeatureKey) =>
  SetMetadata(PLAN_FEATURE_KEY, feature);
