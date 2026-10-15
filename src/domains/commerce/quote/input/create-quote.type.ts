export type CreateQuoteItemInput = {
  productId?: string;
  variantId?: string;
  name: string;
  variantLabel?: string;
  attributes?: Record<string, string | null>;
  imageUrl?: string;
  quantity: number;
};

export type CreateQuoteInput = {
  storeId: string;
  customerId?: string;
  customerEmail: string;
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
