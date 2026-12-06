/**
 * The feature vocabulary a plan can gate on.
 *
 * Lives in the subscriptions domain, not beside the NestJS decorator that
 * reads it — these are business capabilities, and domains were importing
 * them out of a channel folder to get at them.
 */
export type PlanFeatureKey =
  | 'abandonedCarts'
  | 'analyticsBasic'
  | 'analyticsDeep'
  | 'bookings'
  | 'bulkActions'
  | 'barcodes'
  | 'blogPosts'
  | 'bundles'
  | 'customDomain'
  | 'customOrders'
  | 'customerGroups'
  | 'deliveries'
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
  | 'revenueReports'
  | 'comprehensiveReports'
  | 'seoGeneration'
  | 'sms'
  | 'staffActivityLogs'
  | 'subscriberManagement'
  | 'taxSettings'
  | 'webhooks'
  | 'zohoIntegration'
  | 'loyaltyProgram'
  | 'paymentLinks';
