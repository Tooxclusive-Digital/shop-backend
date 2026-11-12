export type RecordOrderPaymentInput = {
  amount: number;
  method:
    | 'bank_transfer'
    | 'cash'
    | 'card_manual'
    | 'other'
    | 'gateway'
    | 'store_credit';
  /** Keep anything paid beyond the balance as store credit. */
  creditExtra?: boolean;
  reference?: string | null;
  note?: string | null;
};
