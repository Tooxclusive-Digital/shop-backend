export type CreatePaymentLinkInput = {
  storeId: string;
  title: string;
  description?: string;
  currency: string;
  amountMinor: number;
  maxUses?: number;
  expiresAt?: string;
};
