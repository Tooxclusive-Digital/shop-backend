export type SendBookingTransferDueEmailInput = {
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
  /** What to transfer now (the deposit, or the full price), in minor units. */
  amountMinor: number;
  currency: string;
  kind: 'deposit' | 'full';
  /** The booking's total, for the balance due on the day after a deposit. */
  totalMinor: number;
  /** When the held time is released if nothing has arrived. */
  holdExpiresAt: string | null;
  /** What the guest quotes on the transfer. */
  reference: string;
  bankDetails: {
    bankName?: string | null;
    accountName?: string | null;
    accountNumber: string;
    sortCode?: string | null;
    instructions?: string | null;
  };
  contactEmail?: string | null;
  contactPhone?: string | null;
};
