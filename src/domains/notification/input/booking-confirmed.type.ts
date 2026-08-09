export type SendBookingConfirmedEmailInput = {
  toEmail: string;
  companyId: string;
  storeId?: string | null;
  appointmentId: string;
  serviceName: string;
  startAt: string;
  guestName: string;
  storeName?: string;
};
