import { BASE } from './constant';

export const WarehouseStaffPermissions = [
  ...BASE,

  // Inventory — read + basic updates (no manage_rules, no approve)
  'inventory.read',
  'inventory.items.read',
  'inventory.items.update',

  // Adjustments — create only, no approval
  'inventory.adjustments.read',
  'inventory.adjustments.create',

  // Transfers — execute, not manage
  'inventory.transfers.read',
  'inventory.transfers.dispatch',
  'inventory.transfers.receive',
  'inventory.transfers.create',
  'inventory.transfers.update',

  // Locations — view only
  'locations.read',

  // Orders — fulfillment focus. They fulfil by confirming dispatches, so
  // they need the Dispatches page rather than orders.update.
  'orders.read',
  'inventory.dispatches.read',
  'fulfillment.manage',
  'fulfillment.manage_returns',

  // Deliveries — people who pack can take orders out too
  'deliveries.read',
  'deliveries.take',

  // Products — picking/packing context
  'products.read',

  // Shipping — execution level
  'shipping.zones.read',
  'shipping.carriers.read',
  'shipping.rates.read',

  // Carts — ops visibility
  'carts.read',
];
