/**
 * The columns of the Stock Movement Summary: why stock on hand changed.
 *
 * Each movement lands in exactly one, so a row adds up: opening plus
 * every column gives closing. Anything not named here (a movement type
 * added later) goes to Other rather than being dropped, so the row still
 * adds up.
 */
export const MOVEMENT_BUCKETS = [
  { key: 'soldOnline', title: 'Sold online' },
  { key: 'soldInStore', title: 'Sold in store' },
  { key: 'returned', title: 'Returned' },
  { key: 'transferIn', title: 'Transferred in' },
  { key: 'transferOut', title: 'Transferred out' },
  // Manual adjustments, named as the adjust form's own notes name them.
  { key: 'adjustedIn', title: 'Stock added' },
  { key: 'adjustedOut', title: 'Stock removed' },
  { key: 'other', title: 'Other' },
] as const;

export type MovementBucket = (typeof MOVEMENT_BUCKETS)[number]['key'];

/** Order channels that are a sale in person: the till and walk-ins. */
export const WALK_IN_CHANNELS = ['pos', 'manual'] as const;

/**
 * Which column a movement belongs in.
 *
 * `walkIn` says whether the order it belongs to was a sale in person
 * (see WALK_IN_CHANNELS); the till's own deductions are in store either
 * way. Manual adjustments split by direction, so stock added and stock
 * removed don't cancel out into a small net figure.
 */
export function movementBucket(
  type: string,
  delta: number,
  walkIn: boolean,
): MovementBucket {
  switch (type) {
    case 'pos_deduct':
    case 'pos_deduct_forced':
      return 'soldInStore';
    case 'fulfill':
      return walkIn ? 'soldInStore' : 'soldOnline';
    case 'return_restock':
      return 'returned';
    case 'transfer_in':
      return 'transferIn';
    case 'transfer_out':
      return 'transferOut';
    case 'adjustment':
      return delta > 0 ? 'adjustedIn' : 'adjustedOut';
    default:
      return 'other';
  }
}
