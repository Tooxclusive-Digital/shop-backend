import { BASE } from './constant';

export const InventoryManagerPermissions = [
  ...BASE,

  // Inventory — full control
  'inventory.read',
  'inventory.items.read',
  'inventory.items.update',
  'inventory.adjust',
  'inventory.manage_rules',
  'inventory.dispatches.read',

  // Locations — full control
  'locations.read',
  'locations.create',
  'locations.update',
  'locations.delete',
  'inventory.locations.assign',

  // Transfers — full control
  'inventory.transfer',
  'inventory.transfers.read',
  'inventory.transfers.dispatch',
  'inventory.transfers.receive',
  'inventory.transfers.resolve',
  'inventory.transfers.create',
  'inventory.transfers.update',
  'inventory.transfers.delete',

  // Adjustments — approval authority
  'inventory.adjustments.read',
  'inventory.adjustments.create',
  'inventory.adjustments.approve',

  // Products — stock context + catalog management
  'products.read',
  'products.catalog.read',
  'products.create',
  'products.update',
  'products.manage_media',
  'categories.read',
  'categories.catalog.read',
  'attributes.read',

  // Orders — visibility + dispatch confirmation (admin UI gates the
  // confirm-dispatch action on orders.update)
  'orders.read',
  'orders.update',

  // Shipping — config awareness
  'shipping.zones.read',
  'shipping.carriers.read',
  'shipping.rates.read',

  // Reports — the stock and catalogue side only
  'reports.inventory',
];
