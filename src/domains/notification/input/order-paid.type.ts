export type SendOrderPaidAdminEmailInput = {
  toEmail: string;
  orderId: string;
  reference: string;
  amount: number | null;
  currency: string;
  channel: string | null;
  paidAt: string | null;
  storeName?: string;
};
