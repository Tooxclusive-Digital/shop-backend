export type AbandonedCartEmailPayload = {
  to: string;
  companyId?: string | null;
  storeId?: string | null;
  storeName: string;
  customerName?: string | null;
  cartTotal: string;
  currency: string;
  items: {
    name: string;
    quantity: number;
    unitPrice: string;
    imageUrl?: string | null;
  }[];
  /** Fallback link, used when the store's own domain can't be found. */
  recoveryUrl: string;
  /** Rebuilt into a link on the store's own domain. */
  recoveryToken?: string | null;
  abandonedAt?: string | null;
};
