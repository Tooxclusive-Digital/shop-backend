export type CreateQuoteItemInput = {
  productId?: string;
  variantId?: string;
  name: string;
  variantLabel?: string;
  attributes?: Record<string, string | null>;
  imageUrl?: string;
  quantity: number;
  /**
   * A custom line's price (no product or variant), in whole currency
   * units as `addCustomItem` takes it. Kept only when staff make the
   * quote; catalogue lines take their product's price.
   */
  unitPrice?: number;
};

export type CreateQuoteInput = {
  storeId: string;
  customerId?: string;
  /** Optional: a customer doesn't need an email. */
  customerEmail?: string | null;
  customerNote?: string;
  customerName?: string;
  paymentTerms?: string;
  status?: string;
  channel?:
    | 'manual'
    | 'pos'
    | 'whatsapp'
    | 'instagram'
    | 'facebook'
    | 'tiktok'
    | 'chowdeck'
    | 'glovo'
    | 'jumia'
    | 'konga'
    | 'amazon';
  meta?: Record<string, unknown>;
  expiresAt?: Date;
  items?: CreateQuoteItemInput[];
  /** The Follow-ups deal it's for. Checked by the caller (DealQuotesService). */
  dealId?: string;
};
