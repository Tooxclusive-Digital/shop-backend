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
};
