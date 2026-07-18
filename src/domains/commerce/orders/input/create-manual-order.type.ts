import { SalesChannel } from './sales-channel.type';

export type CreateManualOrderInput = {
  storeId?: string | null;
  customerId?: string | null;
  currency: string;
  fulfillmentModel?: 'stock_first' | 'payment_first';
  channel?: SalesChannel;
  skipDraft?: boolean;

  /**
   * Order source
   * - manual   -> created directly in admin
   * - quote    -> converted from quote
   * - pos      -> created from POS flow
   * - checkout -> created from storefront checkout
   */
  sourceType?: 'manual' | 'quote' | 'pos' | 'checkout';

  originInventoryLocationId: string;
  shippingAddress?: Record<string, any> | null;
  billingAddress?: Record<string, any> | null;
  quoteRequestId?: string | null;
  zohoOrganizationId?: string | null;
  zohoContactId?: string | null;
  zohoEstimateId?: string | null;
  zohoEstimateNumber?: string | null;
  zohoEstimateStatus?: string | null;
};
