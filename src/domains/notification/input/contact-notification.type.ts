export interface ContactNotificationPayload {
  to: string | string[];
  fromName?: string;
  customerName?: string;
  customerEmail: string;
  subject: string;
  message: string;
  phone?: string;
  company?: string;
  storeName?: string;
  createdAt?: string;
  adminUrl?: string;
}
