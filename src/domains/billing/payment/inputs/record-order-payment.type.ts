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
    | 'gateway';
  reference?: string | null;
  note?: string | null;
};
