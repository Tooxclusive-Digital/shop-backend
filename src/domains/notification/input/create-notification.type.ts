export type NotificationType =
  | 'new_order'
  | 'dispatch_requested'
  | 'payment_received'
  | 'order_cancelled'
  | 'low_stock'
  | 'order_fulfilled'
  | 'new_quote'
  | 'new_booking_request'
  | 'new_booking'
  | 'booking_cancelled'
  | 'deposit_received'
  | 'stock_oversold'
  // Follow-ups, the 8:00 summary and its needed-by warning.
  | 'follow_ups_due'
  | 'deals_needed_soon'
  // Follow-ups, working together: a deal or a follow-up made yours.
  | 'added_to_deal'
  | 'follow_up_assigned'
  // Transfers, each addressed to the people at the location that acts
  // next (docs/transfers/plan.md).
  | 'transfer_requested'
  | 'transfer_declined'
  | 'transfer_dispatched'
  | 'transfer_received_short'
  // Chats: a chat the sales agent passed to the team, and a customer's
  // reply in a chat someone has taken (docs/temi/handover-alerts.md).
  | 'chat_needs_you'
  | 'chat_customer_replied'
  // Deliveries by the store's own riders, each addressed to a person
  // (docs/deliveries/plan.md).
  | 'delivery_new'
  | 'delivery_ready'
  | 'delivery_dispatch'
  | 'delivery_assigned'
  | 'delivery_failed'
  | 'delivery_flagged'
  | 'delivery_cancelled';

export type NotificationChannel = 'in_app' | 'push' | 'both';

export type CreateNotificationInput = {
  companyId: string;
  // Omit for a genuinely company-wide notification (e.g. low_stock
  // spanning multiple locations) — most types (orders, bookings, quotes)
  // belong to one store and should always pass it, since it's what live
  // delivery (Pusher) scopes on.
  storeId?: string | null;
  userId?: string | null;
  type: NotificationType;
  title: string;
  body?: string | null;
  data?: Record<string, any> | null;
  channel?: NotificationChannel;
};
