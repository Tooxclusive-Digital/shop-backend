import { SalesChannel } from './sales-channel.type';

export type CreateManualOrderInput = {
  storeId?: string | null;
  customerId?: string | null;
  currency: string;
  fulfillmentModel?: 'stock_first' | 'payment_first';
  channel?: SalesChannel;
  skipDraft?: boolean;

  /**
   * Order source. createManualOrder saves 'quote' for a quote's order and
   * otherwise leaves the column's default, 'manual'.
   * - manual   -> created directly in admin
   * - quote    -> converted from quote
   * - pos      -> created from POS flow
   * - checkout -> created from storefront checkout
   *
   * A booking's order is a manual order too (so it keeps Add item); the
   * payment code finds it by its appointment to allow a deposit as a
   * legitimate part payment (PaymentService.isBookingOrderInTx).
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

  /** Products picked on the create page, added in the same transaction. */
  items?: { variantId: string; quantity: number; unitPrice?: number | null }[];
  /** Lines that aren't products, added the same way. */
  customItems?: {
    name: string;
    quantity: number;
    unitPrice: number;
    note?: string | null;
  }[];
};
