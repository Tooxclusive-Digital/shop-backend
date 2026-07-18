export type CreateCheckoutFromCartInput = {
  channel?: 'online' | 'pos';
  email?: string;
  originInventoryLocationId?: string;
};
