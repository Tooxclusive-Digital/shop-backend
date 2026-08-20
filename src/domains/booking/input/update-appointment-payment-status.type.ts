export type UpdateAppointmentPaymentStatusInput = {
  paymentStatus: 'succeeded' | 'reversed';
  // Only used on the transition into 'succeeded' — records the deposit as
  // a real payment against the (lazily created) linked order.
  method?: 'bank_transfer' | 'cash' | 'card_manual' | 'other';
  reference?: string;
  note?: string;
};
