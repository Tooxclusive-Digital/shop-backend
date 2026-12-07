export type RecordOrderPaymentInput = {
  amount: number;
  method:
    | 'bank_transfer'
    | 'cash'
    | 'pos'
    | 'card_manual'
    | 'other'
    | 'gateway'
    | 'store_credit'
    | 'exchange_credit';
  /** Keep anything paid beyond the balance as store credit. */
  creditExtra?: boolean;
  reference?: string | null;
  note?: string | null;
  /** The bank account it went into; defaults by method when left out. */
  bankAccountId?: string | null;
};
