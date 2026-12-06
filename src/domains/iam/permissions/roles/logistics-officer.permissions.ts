import { BASE } from './constant';

/**
 * Looks after deliveries at their locations (docs/deliveries/plan.md):
 * hears when an order there is paid for delivery and when it's sent for
 * dispatch, gives deliveries to riders, follows each to the end, and can
 * take one out themselves. Warehouse Staff deliver too. No orders.read:
 * the delivery endpoints return the items, the customer's name, phone and
 * address, and whether it's paid, but no prices.
 */
export const LogisticsOfficerPermissions = [
  ...BASE,
  'deliveries.read',
  'deliveries.take',
  'deliveries.manage',
];
