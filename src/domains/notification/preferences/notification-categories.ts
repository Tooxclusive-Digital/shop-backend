/**
 * The notification categories a person can choose email and push for.
 * Security emails (login codes, password resets, invitations) are not a
 * category: they always go. Billing always reaches at least one owner,
 * whatever the owners choose, so a company can't silence itself into a
 * lockout.
 */
export const NOTIFICATION_CATEGORIES = [
  'orders',
  'dispatch',
  'deliveries',
  'bookings',
  'chats',
  'follow_ups',
  'billing',
  'news',
] as const;

export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export function isNotificationCategory(
  value: string,
): value is NotificationCategory {
  return (NOTIFICATION_CATEGORIES as readonly string[]).includes(value);
}

export const CATEGORY_META: Record<
  NotificationCategory,
  { label: string; description: string }
> = {
  orders: {
    label: 'Orders & payments',
    description:
      "New orders and quotes, payments, cancellations, refunds and returns. Emails come when you're on a store's email list.",
  },
  dispatch: {
    label: 'Dispatch & stock',
    description:
      'Dispatch requests and updates, stock transfers to and from your locations, and stock running out or oversold.',
  },
  deliveries: {
    label: 'Deliveries',
    description:
      'Orders that need delivery from your locations, deliveries given to you, and for whoever looks after deliveries, orders sent for dispatch and deliveries that failed or went without the code.',
  },
  bookings: {
    label: 'Bookings',
    description:
      "New bookings, booking requests and cancellations. Emails come when you're on a store's email list.",
  },
  chats: {
    label: 'Chats',
    description:
      "When a customer is waiting for you in Chats, and when they reply in a chat you've taken. Emails come when you're on a store's email list.",
  },
  follow_ups: {
    label: 'Follow-ups',
    description: 'When someone gives you a deal or a follow-up.',
  },
  billing: {
    label: 'Billing',
    description: 'Your SalesCenta invoices, payment reminders and credits.',
  },
  news: {
    label: 'SalesCenta news',
    description: 'Product updates and announcements from SalesCenta.',
  },
};

/**
 * Categories that never push: their settings have no Push switch. Chats
 * reach the bell and email only, as the app has no Chats (Tyler,
 * 2026-11-19). Deliveries too, until the app has a Deliveries screen to
 * open (docs/deliveries/plan.md, phase 2).
 */
export const NO_PUSH: ReadonlySet<NotificationCategory> = new Set([
  'chats',
  'deliveries',
]);

/**
 * Categories that never email: their settings have no Email switch.
 * Follow-ups reach the bell and the phone only, since the morning summary
 * was the one email they sent.
 */
export const NO_EMAIL: ReadonlySet<NotificationCategory> = new Set([
  'follow_ups',
]);

/**
 * Which category an in-app notification's type belongs to, for push.
 * A type not listed here has no category and is always pushed.
 */
const TYPE_CATEGORY: Record<string, NotificationCategory> = {
  new_order: 'orders',
  new_quote: 'orders',
  payment_received: 'orders',
  payment_recorded: 'orders',
  marked_paid: 'orders',
  deposit_received: 'orders',
  converted_to_lay_buy: 'orders',
  order_cancelled: 'orders',
  order_fulfilled: 'orders',
  fulfilled: 'orders',
  shipping_updated: 'orders',
  refunded: 'orders',
  return_requested: 'orders',
  return_processed: 'orders',

  dispatch_requested: 'dispatch',
  dispatched: 'dispatch',
  transfer_requested: 'dispatch',
  transfer_declined: 'dispatch',
  transfer_dispatched: 'dispatch',
  transfer_received_short: 'dispatch',
  dispatch_cancelled: 'dispatch',
  stock_oversold: 'dispatch',
  return_restock: 'dispatch',
  pos_deduct_forced: 'dispatch',

  new_booking: 'bookings',
  new_booking_request: 'bookings',
  booking_cancelled: 'bookings',

  chat_needs_you: 'chats',
  chat_customer_replied: 'chats',
  instagram_disconnected: 'chats',

  delivery_new: 'deliveries',
  delivery_ready: 'deliveries',
  delivery_dispatch: 'deliveries',
  delivery_assigned: 'deliveries',
  delivery_failed: 'deliveries',
  delivery_flagged: 'deliveries',
  delivery_cancelled: 'deliveries',

  added_to_deal: 'follow_ups',
  follow_up_assigned: 'follow_ups',
};

export function categoryForType(
  type: string | null | undefined,
): NotificationCategory | null {
  return (type && TYPE_CATEGORY[type]) || null;
}
