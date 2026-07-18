export type DiscountValidationContext = {
  cartId: string;
  subtotal: number;
  customerId?: string | null;
  guestToken?: string | null;
};

export type DiscountValidationResult =
  | {
      valid: true;
      discountCodeId: string;
      discountAmount: number;
      type: 'percentage' | 'fixed' | 'free_shipping';
    }
  | { valid: false; reason: string };
