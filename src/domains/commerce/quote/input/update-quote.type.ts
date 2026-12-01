export type UpdateQuoteItemInput = {
  productId?: string;
  variantId?: string;
  name?: string;
  variantLabel?: string;
  attributes?: Record<string, string | null>;
  imageUrl?: string;
  quantity?: number;
};

export type UpdateQuoteInput = {
  storeId?: string;
  customerId?: string | null;
  customerEmail?: string;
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
  /** Null clears it. */
  expiresAt?: Date | null;
  items?: UpdateQuoteItemInput[];
};
