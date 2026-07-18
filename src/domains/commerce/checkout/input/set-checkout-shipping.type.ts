export type SetCheckoutShippingInput = {
  deliveryMethodType: 'shipping';

  // Full address json — must be able to extract country/state/area
  shippingAddress: Record<string, any>;
  countryCode: string;
  state?: string;
  area?: string;
  shippingOptionId?: string;
  shippingRateId?: string;
  carrierId?: string;

  // optional: allow client to pass weight override (normally computed)
  totalWeightGrams?: number;
};
