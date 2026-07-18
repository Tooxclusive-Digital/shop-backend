export type InitializeBillingInput = {
  email: string;
  amountNGN: number;
  reference: string;
  callbackUrl?: string;
  metadata?: Record<string, any>;
};
