export type RecordInvoicePaymentInput = {
  invoiceId: string;
  amount: number;
  currency: string;
  method:
    | 'bank_transfer'
    | 'cash'
    | 'card_manual'
    | 'other'
    | 'gateway'
    | 'pos'
    | 'store_credit'
    | 'exchange_credit';
  /** Keep anything paid beyond the balance as the customer's store credit,
   * instead of refusing it. */
  creditExtra?: boolean;
  reference?: string | null;
  /** The account the money went into. Omitted: the store's default for the
   * method (card: the POS machine's account; transfer: checkout's). */
  bankAccountId?: string | null;
  meta?: any;
  evidenceDataUrl?: string;
  evidenceFileName?: string;
  evidenceNote?: string;
};
