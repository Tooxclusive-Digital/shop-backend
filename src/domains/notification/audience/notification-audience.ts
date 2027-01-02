/**
 * Who a company-wide notification (no userId) is for. One addressed to a
 * person goes to that person only; one for the whole company goes to the
 * people who could act on it:
 * - the store: anyone with access to it (user_store_access), when the
 *   notification has one. Without access to a store, nothing from it.
 * - the role: anyone whose role can see that kind of thing, by the
 *   permission its admin page needs.
 *
 * The same rule decides the push, the bell and the live toast. People's
 * own choices (push off for a category) apply on top.
 */
const TYPE_PERMISSION: Record<string, string> = {
  new_order: 'orders.read',
  order_cancelled: 'orders.read',
  order_fulfilled: 'orders.read',
  fulfilled: 'orders.read',
  shipping_updated: 'orders.read',
  converted_to_lay_buy: 'orders.read',
  return_requested: 'orders.read',
  return_processed: 'orders.read',

  new_quote: 'quotes.read',

  payment_received: 'payments.read',
  payment_recorded: 'payments.read',
  marked_paid: 'payments.read',
  refunded: 'payments.read',

  dispatch_requested: 'inventory.dispatches.read',
  dispatched: 'inventory.dispatches.read',
  dispatch_cancelled: 'inventory.dispatches.read',
  stock_oversold: 'inventory.read',
  return_restock: 'inventory.read',
  pos_deduct_forced: 'inventory.read',

  new_booking: 'bookings.appointments.read',
  new_booking_request: 'bookings.appointments.read',
  booking_cancelled: 'bookings.appointments.read',
  // A booking deposit, sent from the appointment.
  deposit_received: 'bookings.appointments.read',

  // A chat the sales agent passed to the team. A reply in a chat someone
  // has taken goes to that person only, so it needs no entry.
  chat_needs_you: 'inbox.read',
  // Whoever can connect the account again.
  instagram_disconnected: 'inbox.manage',
};

/** The permission needed to see a company-wide notification of this
 *  type, or null when any role can. */
export function permissionForType(
  type: string | null | undefined,
): string | null {
  return (type && TYPE_PERMISSION[type]) || null;
}

/** Every permission the map uses, to look up only those a person holds. */
export const AUDIENCE_PERMISSIONS = [
  ...new Set(Object.values(TYPE_PERMISSION)),
];

/** The types a person can't see, given the permissions they hold. */
export function hiddenTypes(held: ReadonlySet<string>): string[] {
  return Object.entries(TYPE_PERMISSION)
    .filter(([, permission]) => !held.has(permission))
    .map(([type]) => type)
    .sort();
}
