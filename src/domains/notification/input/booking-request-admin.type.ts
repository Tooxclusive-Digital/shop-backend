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
  addons?: { name: string; priceMinor: number; response?: string }[];
  customerNote?: string | null;
  storeName?: string;
  timezone?: string | null;
  requiresApproval?: boolean;
};
