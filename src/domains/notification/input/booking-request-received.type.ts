export type SendBookingRequestReceivedEmailInput = {
  toEmail: string;
  companyId: string;
  storeId: string;
  appointmentId: string;
  serviceName: string;
  startAt: string;
  endAt?: string;
  guestName: string;
  storeName?: string;
  timezone?: string | null;
  locale?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  reference?: string | null;
};
