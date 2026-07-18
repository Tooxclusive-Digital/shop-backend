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
    | 'pos';
  reference?: string | null;
  meta?: any;
  evidenceDataUrl?: string;
  evidenceFileName?: string;
  evidenceNote?: string;
};
