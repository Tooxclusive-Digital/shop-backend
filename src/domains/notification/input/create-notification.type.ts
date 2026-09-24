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
  | 'stock_oversold';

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
