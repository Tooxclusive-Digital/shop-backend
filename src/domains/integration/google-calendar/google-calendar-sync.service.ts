// src/domains/integration/google-calendar/google-calendar-sync.service.ts
import { Inject, Injectable, Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import axios from 'axios';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import type { db } from 'src/infrastructure/drizzle/types/drizzle';
import { appointments } from 'src/infrastructure/drizzle/schema';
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
@Injectable()
export class GoogleCalendarSyncService {
  private readonly logger = new Logger(GoogleCalendarSyncService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly googleCalendarService: GoogleCalendarService,
  ) {}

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

  private buildEventPayload(appointment: typeof appointments.$inferSelect) {
    return {
      summary: `${appointment.guestName}`.trim() || 'Booking',
      description: [
        appointment.customerNote,
        appointment.guestEmail ? `Guest: ${appointment.guestEmail}` : null,
        appointment.guestPhone ? `Phone: ${appointment.guestPhone}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
      start: { dateTime: new Date(appointment.startAt).toISOString() },
      end: { dateTime: new Date(appointment.endAt).toISOString() },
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
      )}/events`,
      this.buildEventPayload(appointment),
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
      )}/events/${encodeURIComponent(googleEventId)}`,
      this.buildEventPayload(appointment),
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
        )}/events/${encodeURIComponent(googleEventId)}`,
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
