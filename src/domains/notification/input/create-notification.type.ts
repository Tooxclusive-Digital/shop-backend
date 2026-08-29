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
  | 'deposit_received';

export type NotificationChannel = 'in_app' | 'push' | 'both';

export type CreateNotificationInput = {
  companyId: string;
  userId?: string | null;
  type: NotificationType;
  title: string;
  body?: string | null;
  data?: Record<string, any> | null;
  channel?: NotificationChannel;
};
