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
  /** Already paid towards the booking (online, or recorded by the merchant). */
  paidMinor?: number | null;
  currency?: string | null;
  depositPercent?: number | null;
  depositMinor?: number | null;

  addons?: { name: string; priceMinor: number; response?: string }[];

  /** Only present when bank transfer is enabled on the store. */
  bankDetails?: {
    bankName?: string | null;
    accountName?: string | null;
    accountNumber?: string | null;
    sortCode?: string | null;
    instructions?: string | null;
  } | null;

  termsUrl?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  notes?: string | null;
  reference?: string | null;
};
