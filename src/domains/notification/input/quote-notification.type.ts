import { QuoteNotificationItem } from '../email/templates/quote-notification.html';

export interface QuoteNotificationPayload {
  to: string | string[];
  fromName?: string;
  storeName?: string;
  customerEmail: string;
  customerName?: string;
  quoteId: string;
  customerNote?: string | null;
  items: QuoteNotificationItem[];
}
