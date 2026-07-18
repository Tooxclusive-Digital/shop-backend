export type SetCheckoutPickupInput = {
  deliveryMethodType: 'pickup';
  pickupLocationId: string;

  // optionally keep billing address independent
  billingAddress?: Record<string, any>;
};
