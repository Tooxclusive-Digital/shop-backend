export type CheckoutPaymentMethodType =
  | 'gateway'
  | 'bank_transfer'
  | 'cash'
  | 'whatsapp';

// paymentProvider/customerName/customerPhone mirror the DTO's type-level
// declarations: required at the type level, but only validated/present at
// runtime for the matching paymentMethodType (ValidateIf in the DTO).
export type CompleteCheckoutInput = {
  paymentMethodType: CheckoutPaymentMethodType;
  paymentProvider: string;
  customerName: string;
  customerPhone: string;
};
