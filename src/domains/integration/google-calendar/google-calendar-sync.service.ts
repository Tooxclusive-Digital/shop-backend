// src/domains/integration/google-calendar/google-calendar-sync.service.ts
import { Inject, Injectable, Logger } from '@nestjs/common';
import { inArray, and, eq } from 'drizzle-orm';
import axios from 'axios';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import type { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  appointments,
  bookingLocations,
  serviceAddons,
  services,
} from 'src/infrastructure/drizzle/schema';
import { GoogleCalendarService } from './google-calendar.service';
import { getGoogleCalendarApiBase } from './google-calendar.oauth';

// One-way push: appointment (this system) -> the store's connected Google
// Calendar. Never reads Google's data back — the app's own schedule view
// stays the single source of truth for what staff see. Modeled directly
// on ZohoBooksService's create/sync/upsert pattern (zoho-books.service.ts):
// load the connection, get a valid access token, call the external API,
// store the external id + sync state back on our own row.
//
// Every method here is designed to be called fire-and-forget from
// AppointmentsService — a Google API failure must never block or slow
// down booking creation/cancellation, so callers should not await these
// on the request's critical path (matches the existing non-blocking
// confirmation-email pattern already in AppointmentsService).

/**
 * The address as a calendar or map expects to read it.
 *
 * Parts are stored separately so they can be composed in order; empty
 * ones drop out rather than leaving stray commas.
 */
function composeAddress(loc: {
  addressLine?: string | null;
  city?: string | null;
  region?: string | null;
  postalCode?: string | null;
  country?: string | null;
}): string {
  return [loc.addressLine, loc.city, loc.region, loc.postalCode, loc.country]
    .map((p) => p?.trim())
    .filter(Boolean)
    .join(', ');
}

/** Minor units to a readable amount, e.g. 4500000 -> ₦45,000.00. */
function formatMoneyMinor(minor: number, currency: string | null): string {
  const code = currency || 'NGN';
  try {
    return new Intl.NumberFormat('en-NG', {
      style: 'currency',
      currency: code,
    }).format(minor / 100);
  } catch {
    return `${code} ${(minor / 100).toFixed(2)}`;
  }
}

@Injectable()
export class GoogleCalendarSyncService {
  private readonly logger = new Logger(GoogleCalendarSyncService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly googleCalendarService: GoogleCalendarService,
  ) {}

  /**
   * Whether this appointment may leave our system as a calendar invite.
   *
   * The event carries the address and invites the guest by email, so it is
   * the moment the venue is handed over. That only happens once the merchant
   * has marked the deposit received — a booking request that has merely been
   * accepted is not a commitment, and an accepted-then-abandoned booking
   * would otherwise have given away the address for nothing.
   *
   * Enforced here rather than at each call site: this service has four
   * callers, and the acceptance path previously reached it without any such
   * check, which is exactly how the address went out early.
   */
  private isCommitted(appointment: typeof appointments.$inferSelect): boolean {
    // No deposit on the booking means there is nothing to wait for — the
    // slot is as committed as it will ever be.
    if (!appointment.depositMinor) return true;
    return appointment.paymentStatus === 'succeeded';
  }

  async pushAppointmentCreated(
    companyId: string,
    storeId: string,
    appointmentId: string,
  ): Promise<void> {
    const connection =
      await this.googleCalendarService.findActiveForStoreOrNull(
        companyId,
        storeId,
      );
    if (!connection) return; // integration not connected — no-op, not an error

    try {
      const [appointment] = await this.db
        .select()
        .from(appointments)
        .where(eq(appointments.id, appointmentId))
        .limit(1)
        .execute();
      if (!appointment) return;
      // Not yet paid for — the address and the guest invite wait.
      if (!this.isCommitted(appointment)) return;

      const accessToken = await this.googleCalendarService.getValidAccessToken(
        companyId,
        storeId,
      );

      const event = await this.createGoogleEvent(
        accessToken,
        connection.googleCalendarId,
        appointment,
      );

      await this.db
        .update(appointments)
        .set({
          googleEventId: event.id,
          googleSyncedAt: new Date(),
          googleSyncError: null,
          updatedAt: new Date(),
        })
        .where(eq(appointments.id, appointmentId))
        .execute();

      await this.googleCalendarService.touchLastSynced(companyId, storeId);
    } catch (err: any) {
      await this.recordSyncFailure(appointmentId, err);
    }
  }

  async pushAppointmentUpdated(
    companyId: string,
    storeId: string,
    appointmentId: string,
  ): Promise<void> {
    const connection =
      await this.googleCalendarService.findActiveForStoreOrNull(
        companyId,
        storeId,
      );
    if (!connection) return;

    try {
      const [appointment] = await this.db
        .select()
        .from(appointments)
        .where(eq(appointments.id, appointmentId))
        .limit(1)
        .execute();
      if (!appointment) return;
      if (!this.isCommitted(appointment)) return;

      const accessToken = await this.googleCalendarService.getValidAccessToken(
        companyId,
        storeId,
      );

      if (!appointment.googleEventId) {
        // Original create push never landed (e.g. connected after this
        // appointment already existed, or the create attempt failed) —
        // fall back to creating it now instead of erroring on a PATCH to
        // a non-existent event.
        await this.pushAppointmentCreated(companyId, storeId, appointmentId);
        return;
      }

      const event = await this.updateGoogleEvent(
        accessToken,
        connection.googleCalendarId,
        appointment.googleEventId,
        appointment,
      );

      await this.db
        .update(appointments)
        .set({
          googleEventId: event.id,
          googleSyncedAt: new Date(),
          googleSyncError: null,
          updatedAt: new Date(),
        })
        .where(eq(appointments.id, appointmentId))
        .execute();

      await this.googleCalendarService.touchLastSynced(companyId, storeId);
    } catch (err: any) {
      await this.recordSyncFailure(appointmentId, err);
    }
  }

  async pushAppointmentCancelled(
    companyId: string,
    storeId: string,
    appointmentId: string,
  ): Promise<void> {
    const connection =
      await this.googleCalendarService.findActiveForStoreOrNull(
        companyId,
        storeId,
      );
    if (!connection) return;

    try {
      const [appointment] = await this.db
        .select()
        .from(appointments)
        .where(eq(appointments.id, appointmentId))
        .limit(1)
        .execute();
      if (!appointment?.googleEventId) return; // never synced — nothing to remove

      const accessToken = await this.googleCalendarService.getValidAccessToken(
        companyId,
        storeId,
      );

      await this.deleteGoogleEvent(
        accessToken,
        connection.googleCalendarId,
        appointment.googleEventId,
      );

      await this.db
        .update(appointments)
        .set({
          googleEventId: null,
          googleSyncedAt: new Date(),
          googleSyncError: null,
          updatedAt: new Date(),
        })
        .where(eq(appointments.id, appointmentId))
        .execute();

      await this.googleCalendarService.touchLastSynced(companyId, storeId);
    } catch (err: any) {
      await this.recordSyncFailure(appointmentId, err);
    }
  }

  /* ---------------------------------- */
  /* Google Calendar API calls           */
  /* ---------------------------------- */

  /**
   * Where the booking happens.
   *
   * The client's own address wins when present: that is a travel booking,
   * and sending the studio address would send them to the wrong place.
   * Falls back to the named premises, then the store default, then
   * nothing.
   */
  /**
   * Where the booking happens.
   *
   * A travel booking must never show the merchant's own address. That is
   * the merchant's home in most cases, and the appointment is not there —
   * so falling back to it would both misdirect the client and hand out an
   * address for no reason.
   *
   * The client's address arrives as the text response on an add-on that
   * asks for it ("Home service charge" → "What's your address"). When
   * such an add-on is selected the booking is a travel one, and the
   * merchant's premises are not a valid fallback: better no location at
   * all than the wrong one.
   */
  private async resolveLocation(
    appointment: typeof appointments.$inferSelect,
  ): Promise<string | null> {
    const meta = (appointment.metadata ?? {}) as {
      location?: { address?: string };
      addons?: { id?: string; name: string }[];
      addonResponses?: Record<string, string>;
    };

    // Explicit override wins, whatever else is selected.
    if (meta.location?.address?.trim()) return meta.location.address.trim();

    // Any selected add-on that asked for an address makes this a travel
    // booking.
    const selectedIds = (meta.addons ?? [])
      .map((a) => a.id)
      .filter((id): id is string => Boolean(id));

    if (selectedIds.length) {
      // Declared type, not a guess from the label. requiresText alone
      // would also match "any allergies?", whose answer is not a place.
      const addressAddons = await this.db
        .select({ id: serviceAddons.id })
        .from(serviceAddons)
        .where(
          and(
            eq(serviceAddons.companyId, appointment.companyId),
            eq(serviceAddons.responseType, 'address'),
            inArray(serviceAddons.id, selectedIds),
          ),
        );

      for (const a of addressAddons) {
        const answer = meta.addonResponses?.[a.id]?.trim();
        if (answer) return answer;
      }

      // An address add-on was selected but left unanswered. It is still a
      // travel booking, so the merchant's premises stay hidden.
      if (addressAddons.length) return null;
    }

    const [loc] = appointment.locationId
      ? await this.db
          .select()
          .from(bookingLocations)
          .where(eq(bookingLocations.id, appointment.locationId))
          .limit(1)
      : await this.db
          .select()
          .from(bookingLocations)
          .where(
            and(
              eq(bookingLocations.storeId, appointment.storeId),
              eq(bookingLocations.isDefault, true),
              eq(bookingLocations.isActive, true),
            ),
          )
          .limit(1);

    return loc ? composeAddress(loc) || null : null;
  }

  /** The booked service's name, for the event title and description. */
  private async serviceName(serviceId: string | null): Promise<string | null> {
    if (!serviceId) return null;
    const [row] = await this.db
      .select({ name: services.name })
      .from(services)
      .where(eq(services.id, serviceId))
      .limit(1);
    return row?.name ?? null;
  }

  private buildEventPayload(
    appointment: typeof appointments.$inferSelect,
    location?: string | null,
    serviceName?: string | null,
  ) {
    // Deposit paid, so what is left is what they bring on the day. The
    // calendar entry is what a client opens that morning; the
    // confirmation email is three weeks old by then.
    const meta = (appointment.metadata ?? {}) as {
      addons?: { name: string; priceMinor: number }[];
    };

    // priceMinor is the service alone. The add-ons are what the client
    // also owes, so leaving them out understated the balance — a £120
    // booking with a £60 deposit read as £10 due.
    const addonsTotalMinor = (meta.addons ?? []).reduce(
      (sum, a) => sum + (a.priceMinor || 0),
      0,
    );
    const outstanding =
      (appointment.priceMinor ?? 0) +
      addonsTotalMinor -
      (appointment.depositMinor ?? 0);
    const balanceLine =
      outstanding > 0
        ? `Balance due on the day: ${formatMoneyMinor(outstanding, appointment.currency)}`
        : null;

    const lines = [
      // The service first — it is what was booked. Add-ons follow as
      // qualifiers rather than standing in for it.
      serviceName ? `1x ${serviceName}` : null,
      ...(meta.addons?.map((a) => `1x ${a.name}`) ?? []),
      appointment.customerNote ? `Notes:\n${appointment.customerNote}` : null,
      // The balance is meaningful here precisely because this event only
      // exists once the deposit has been received — so it reads as "what is
      // still owed on the day" rather than as a bill attached to a booking
      // nobody has committed to yet.
      balanceLine,
      // Short and quotable: the reference a client reads back over the
      // phone, not the full uuid.
      `Booking reference:\n${appointment.id.slice(-6).toUpperCase()}`,
      // Attribution, not organiser: the event stays on the merchant's
      // calendar under their name, so their client relationship is
      // untouched. A line at the foot of the description is visible
      // without claiming the booking is ours.
      `Booked with SalesCenta — ${process.env.LANDING_PAGE_URL ?? 'https://salescenta.com'}`,
    ];

    return {
      summary: serviceName
        ? `Booking reserved — ${serviceName}`
        : `${appointment.guestName}`.trim() || 'Booking',
      description: lines.filter(Boolean).join('\n\n'),
      start: { dateTime: new Date(appointment.startAt).toISOString() },
      end: { dateTime: new Date(appointment.endAt).toISOString() },
      // Omitted entirely when unknown — Google renders a blank location
      // field as nothing, which beats showing a placeholder.
      ...(location ? { location } : {}),
      // Without attendees nobody is invited, and without sendUpdates
      // Google will not email them. Together these are what turn a
      // private calendar entry into the invitation a client receives —
      // and what makes a reschedule show the struck-out old time.
      ...(appointment.guestEmail
        ? { attendees: [{ email: appointment.guestEmail }] }
        : {}),
    };
  }

  private async createGoogleEvent(
    accessToken: string,
    calendarId: string,
    appointment: typeof appointments.$inferSelect,
  ) {
    const res = await axios.post(
      `${getGoogleCalendarApiBase()}/calendars/${encodeURIComponent(
        calendarId,
      )}/events?sendUpdates=all`,
      this.buildEventPayload(
        appointment,
        await this.resolveLocation(appointment),
        await this.serviceName(appointment.serviceId),
      ),
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    return res.data as { id: string };
  }

  private async updateGoogleEvent(
    accessToken: string,
    calendarId: string,
    googleEventId: string,
    appointment: typeof appointments.$inferSelect,
  ) {
    const res = await axios.patch(
      `${getGoogleCalendarApiBase()}/calendars/${encodeURIComponent(
        calendarId,
      )}/events/${encodeURIComponent(googleEventId)}?sendUpdates=all`,
      this.buildEventPayload(
        appointment,
        await this.resolveLocation(appointment),
        await this.serviceName(appointment.serviceId),
      ),
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    return res.data as { id: string };
  }

  private async deleteGoogleEvent(
    accessToken: string,
    calendarId: string,
    googleEventId: string,
  ) {
    try {
      await axios.delete(
        `${getGoogleCalendarApiBase()}/calendars/${encodeURIComponent(
          calendarId,
        )}/events/${encodeURIComponent(googleEventId)}?sendUpdates=all`,
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );
    } catch (err: any) {
      // Already deleted/missing on Google's side — treat as success, not
      // an error, since the end state (no event on the calendar) is what
      // we wanted anyway.
      if (err?.response?.status === 404 || err?.response?.status === 410) {
        return;
      }
      throw err;
    }
  }

  private async recordSyncFailure(appointmentId: string, err: any) {
    const message =
      err?.response?.data?.error?.message ?? err?.message ?? 'Unknown error';
    this.logger.warn(
      `[GoogleCalendarSync] Failed to sync appointment ${appointmentId}: ${message}`,
    );
    try {
      await this.db
        .update(appointments)
        .set({ googleSyncError: message, updatedAt: new Date() })
        .where(eq(appointments.id, appointmentId))
        .execute();
    } catch {
      // Swallow — recording the failure must not itself throw and mask
      // the original error path this was called from.
    }
  }
}
