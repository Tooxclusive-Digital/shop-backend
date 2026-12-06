import { BASE } from './constant';

/**
 * A rider: takes orders to customers (docs/deliveries/plan.md). Sees the
 * deliveries leaving their locations and what a rider needs for each, and
 * nothing else. No orders.read: the delivery endpoints return the items,
 * the customer's name, phone and address, and whether it's paid, but no
 * prices.
 */
export const LogisticsOfficerPermissions = [
  ...BASE,
  'deliveries.read',
  'deliveries.take',
];
