export type SendDepositReceivedEmailInput = {
  toEmail: string;
  companyId: string;
  storeId?: string | null;
  appointmentId: string;
  serviceName: string;
  startAt: string;
  guestName: string;
  storeName?: string;

  timezone?: string | null;
  locale?: string | null;

  currency?: string | null;
  depositPercent?: number | null;
  depositMinor: number;
  /** Full booking total (service + add-ons) — used to show the remaining balance. */
  totalMinor?: number | null;

  contactEmail?: string | null;
  contactPhone?: string | null;
  reference?: string | null;
};
