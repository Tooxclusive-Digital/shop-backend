export type SendBookingRequestAdminEmailInput = {
  toEmail: string;
  appointmentId: string;
  serviceName: string;
  startAt: string;
  guestName: string;
  guestEmail: string;
  guestPhone?: string | null;
  priceMinor: number | null;
  currency: string;
  addons?: { name: string; priceMinor: number; currency: string }[];
  customerNote?: string | null;
  storeName?: string;
};
