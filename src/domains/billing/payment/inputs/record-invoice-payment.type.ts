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
    | 'store_credit';
  /** Keep anything paid beyond the balance as the customer's store credit,
   * instead of refusing it. */
  creditExtra?: boolean;
  reference?: string | null;
  meta?: any;
  evidenceDataUrl?: string;
  evidenceFileName?: string;
  evidenceNote?: string;
};
