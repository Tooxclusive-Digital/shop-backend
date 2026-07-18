export type RecordOrderPaymentInput = {
  amount: number;
  method: 'bank_transfer' | 'cash' | 'card_manual' | 'other' | 'gateway';
  reference?: string | null;
  note?: string | null;
};
