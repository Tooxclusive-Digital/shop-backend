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

  // Free-form extension point — currently used to snapshot selected
  // service_addons (name + price at booking time) so they survive on the
  // appointment record even if the WhatsApp thread that originally
  // carried them is lost. See appointments.schema.ts's metadata column.
  metadata?: Record<string, unknown>;
};
