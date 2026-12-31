import type { StoreCreditKind } from 'src/infrastructure/drizzle/schema/customers/store-credit-entries.schema';

/**
 * Store credit that came out of money already paid on an order: an
 * overpayment kept, an item dropped, a total lowered. That money no longer
 * counts toward the order.
 */
export const MOVED_OFF_ORDER = [
  'overpaid',
  'dropped_item',
  'order_reduced',
] as const satisfies readonly StoreCreditKind[];
