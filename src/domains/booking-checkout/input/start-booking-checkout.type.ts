export type StartBookingCheckoutInput = {
  storeId: string;
  serviceId: string;
  resourceId?: string; // optional — auto-picked if omitted (single-resource stores)
  customerId?: string;

  guestName: string;
  guestEmail: string;
  guestPhone?: string;

  startAt: string; // ISO — must match a currently-available slot
  partySize?: number;

  customerNote?: string;

  // Merchant lets the deposit be paid, or the full amount up front — the
  // caller (storefront) decides which the customer chose; this domain
  // only computes what that amount actually is.
  payDepositOnly?: boolean;
};
