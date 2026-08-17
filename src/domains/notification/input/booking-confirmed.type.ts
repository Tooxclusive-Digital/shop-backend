export type SendBookingConfirmedEmailInput = {
  toEmail: string;
  companyId: string;
  storeId?: string | null;
  appointmentId: string;
  serviceName: string;
  startAt: string;
  guestName: string;
  storeName?: string;

  endAt?: string;
  durationMinutes?: number | null;
  timezone?: string | null;
  locale?: string | null;

  priceMinor?: number | null;
  currency?: string | null;
  depositPercent?: number | null;
  depositMinor?: number | null;

  addons?: { name: string; priceMinor: number }[];

  termsUrl?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  notes?: string | null;
  reference?: string | null;
};
