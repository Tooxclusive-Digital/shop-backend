export type RecordOrderPaymentInput = {
  orderId: string;
  amount: number;
  currency: string;
  method:
    | 'bank_transfer'
    | 'cash'
    | 'pos'
    | 'card_manual'
    | 'other'
    | 'gateway'
    | 'store_credit';
  /** Keep anything paid beyond the balance as the customer's store credit,
   * instead of refusing it. */
  creditExtra?: boolean;
  reference?: string | null;
  note?: string | null;
};
