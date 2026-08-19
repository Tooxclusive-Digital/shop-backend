export type CreateAppointmentInput = {
  serviceId: string;
  resourceId?: string; // optional — auto-picked if omitted (single-resource stores)
  customerId?: string;

  guestName: string;
  guestEmail: string;
  guestPhone?: string;

  startAt: string; // ISO — must match a currently-available slot
  partySize?: number;

  customerNote?: string;

  source?: 'storefront' | 'admin';

  // Sum of selected service_addons' priceMinor, if any — added to the
  // service's own priceMinor only for the deposit calculation (deposit is
  // a % of the full booking, not just the service). Does NOT get stored as
  // appointments.priceMinor, which stays the service price alone so email/
  // UI line items can list addons separately without double-counting.
  addonsTotalMinor?: number;

  // Free-form extension point — currently used to snapshot selected
  // service_addons (name + price at booking time) so they survive on the
  // appointment record even if the WhatsApp thread that originally
  // carried them is lost. See appointments.schema.ts's metadata column.
  metadata?: Record<string, unknown>;
};
