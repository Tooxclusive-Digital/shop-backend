export type OrderDeliveryMethod = 'shipping' | 'pickup' | 'in_store';

export type SetOrderDeliveryInput = {
  type: OrderDeliveryMethod;
  /** Shipping only: what staff call it, e.g. "GIG Logistics". */
  methodLabel?: string | null;
  /** Pickup only: one of the store's pickup locations. */
  pickupLocationId?: string | null;
  /** Shipping only; left out keeps the current fee. Pickup and in-store
   *  orders carry no delivery fee. */
  fee?: number;
};
