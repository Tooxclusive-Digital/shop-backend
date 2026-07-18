export type CreateCartInput = {
  guestToken?: string;
  customerId?: string;
  currency?: string;

  // optional: decide cart mode at creation time
  channel?: 'online' | 'pos';

  // optional: POS/store origin
  originInventoryLocationId?: string;
};
