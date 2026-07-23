export type SendOrderPaymentConfirmedEmailInput = {
  toEmail: string;
  orderId: string;
  orderNumber: string;
  amount: number | null;
  currency: string;
  method: 'bank_transfer' | 'gateway' | 'cash' | 'card_manual' | 'other';
  paidAt: string | null;
  storeName?: string;
};
