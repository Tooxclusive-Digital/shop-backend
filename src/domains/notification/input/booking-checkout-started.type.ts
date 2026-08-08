export type SendBookingCheckoutStartedEmailInput = {
  toEmail: string;
  companyId: string;
  storeId?: string | null;
  orderId: string;
  orderNumber: string;
  serviceName: string;
  startAt: string; // ISO
  amountDueMinor: number;
  currency: string;
  isDeposit: boolean;
  storeName?: string;
};
