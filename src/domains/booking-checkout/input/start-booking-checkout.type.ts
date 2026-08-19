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

  // Store-wide add-ons the guest selected (see service-addons.schema.ts) —
  // included in the WhatsApp message only, since no payment is collected
  // here; the merchant confirms/charges for them manually.
  addonIds?: string[];
  addonResponses?: Record<string, string>;
};
