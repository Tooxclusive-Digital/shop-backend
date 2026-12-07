export type SendOrderPaymentConfirmedEmailInput = {
  toEmail: string;
  companyId: string;
  storeId?: string | null;
  orderId: string;
  orderNumber: string;
  amount: number | null;
  currency: string;
  method:
    | 'bank_transfer'
    | 'gateway'
    | 'cash'
    | 'card_manual'
    | 'other'
    | 'store_credit'
    | 'exchange_credit';
  paidAt: string | null;
  storeName?: string;
  /** The customer's first name, for the greeting. */
  customerName?: string | null;
  /** Public URL of the receipt PDF — when set, it's attached to the email
   * directly instead of only linking back to the storefront order page. */
  receiptPdfUrl?: string | null;
};
