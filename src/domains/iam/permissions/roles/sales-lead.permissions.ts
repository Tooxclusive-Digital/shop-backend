import { SalesPermissions } from './sales.permissions';

/**
 * Sales, plus sight of the catalogue, the stock and how the business is
 * doing. Everything added is read only, except two transfer steps for the
 * shop they work at: asking for stock (requests come only from Sales
 * Leads) and receiving it (docs/transfers/plan.md).
 *
 * It exists so a lead doesn't have to be made a Manager just to open the
 * Products page: products.read only feeds order creation, and the page
 * itself needs products.catalog.read.
 */
export const SalesLeadPermissions = [
  ...SalesPermissions,

  // Catalogue pages
  'products.catalog.read',
  'categories.catalog.read',

  // Stock movements, transfers and dispatches
  'inventory.adjustments.read',
  'inventory.transfers.read',
  'inventory.transfers.request',
  'inventory.transfers.receive',
  'inventory.dispatches.read',

  // The Overview figures and the Analytics pages
  'analytics.read',

  // Every deal, not only their own
  'deals.read_all',
];
