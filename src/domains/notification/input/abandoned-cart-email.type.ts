export type AbandonedCartEmailPayload = {
  to: string;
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
  recoveryUrl: string;
  abandonedAt?: string | null;
};
