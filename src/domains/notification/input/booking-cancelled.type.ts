export type SendBookingCancelledEmailInput = {
  toEmail: string;
  companyId: string;
  storeId?: string | null;
  appointmentId: string;
  serviceName: string;
  startAt: string;
  guestName: string;
  storeName?: string;

  endAt?: string;
  timezone?: string | null;
  locale?: string | null;

  /** Shown to the guest so they understand why — omitted if none was given. */
  cancellationReason?: string | null;

  contactEmail?: string | null;
  contactPhone?: string | null;
  reference?: string | null;
};
