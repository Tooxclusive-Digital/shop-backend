import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, gt, isNull, lte, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  appointments,
  bookingLocations,
  bookingResources,
  services,
  stores,
} from 'src/infrastructure/drizzle/schema';
import { BookingReminderNotificationService } from 'src/domains/notification/email/services/booking-reminder.service';

/** How far ahead of an appointment the reminder goes. */
export const REMINDER_LEAD_MS = 24 * 60 * 60 * 1000;

/** At most this many per sweep; the next sweep picks up the rest. */
const BATCH = 200;

/**
 * The day-before reminder for confirmed appointments.
 *
 * An appointment is due once it starts within the next 24 hours. Only
 * bookings made more than 24 hours ahead get one: for anything booked
 * later, the confirmation went out recently enough to do the same job.
 *
 * Each reminder is claimed before it is sent, by stamping
 * `metadata.reminderSentAt` where it is still empty, so two sweeps (or two
 * servers) can never send the same one twice. A send that fails is
 * unclaimed again so the next sweep retries it.
 */
@Injectable()
export class BookingRemindersService {
  private readonly logger = new Logger(BookingRemindersService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly email: BookingReminderNotificationService,
  ) {}

  async sendDueReminders(now = new Date()): Promise<number> {
    const due = await this.db
      .select({
        id: appointments.id,
        companyId: appointments.companyId,
        storeId: appointments.storeId,
        guestName: appointments.guestName,
        guestEmail: appointments.guestEmail,
        startAt: appointments.startAt,
        endAt: appointments.endAt,
        serviceName: services.name,
        durationMinutes: services.durationMinutes,
        timezone: bookingResources.timezone,
        storeName: stores.name,
        storeEmail: stores.storeEmail,
        locale: stores.defaultLocale,
        locationName: bookingLocations.name,
        addressLine: bookingLocations.addressLine,
        city: bookingLocations.city,
        directions: bookingLocations.directions,
      })
      .from(appointments)
      .leftJoin(services, eq(services.id, appointments.serviceId))
      .leftJoin(
        bookingResources,
        eq(bookingResources.id, appointments.resourceId),
      )
      .leftJoin(stores, eq(stores.id, appointments.storeId))
      .leftJoin(
        bookingLocations,
        eq(bookingLocations.id, appointments.locationId),
      )
      .where(
        and(
          eq(appointments.status, 'confirmed'),
          isNull(appointments.cancelledAt),
          gt(appointments.startAt, now),
          lte(appointments.startAt, new Date(now.getTime() + REMINDER_LEAD_MS)),
          sql`${appointments.createdAt} <= ${appointments.startAt} - interval '24 hours'`,
          sql`${appointments.metadata} ->> 'reminderSentAt' is null`,
        ),
      )
      .orderBy(appointments.startAt)
      .limit(BATCH);

    let sent = 0;
    for (const a of due) {
      if (!(await this.claim(a.id, now))) continue;

      try {
        await this.email.sendBookingReminderEmail({
          toEmail: a.guestEmail,
          companyId: a.companyId,
          storeId: a.storeId,
          guestName: a.guestName,
          serviceName: a.serviceName ?? 'your appointment',
          startAt: (a.startAt as Date).toISOString(),
          endAt: (a.endAt as Date).toISOString(),
          durationMinutes: a.durationMinutes ?? null,
          timezone: a.timezone ?? null,
          locale: a.locale ?? null,
          storeName: a.storeName ?? undefined,
          location: venue(a.locationName, a.addressLine, a.city),
          directions: a.directions ?? null,
          contactEmail: a.storeEmail ?? null,
          reference: a.id.slice(0, 8).toUpperCase(),
        });
        sent++;
      } catch (err: any) {
        await this.unclaim(a.id);
        this.logger.warn(
          `Booking reminder for ${a.id} failed, will retry: ${err?.message}`,
        );
      }
    }
    return sent;
  }

  /** Stamps the reminder as sent; false when another sweep got there first. */
  private async claim(id: string, now: Date): Promise<boolean> {
    const rows = await this.db
      .update(appointments)
      .set({
        metadata: sql`${appointments.metadata} || jsonb_build_object('reminderSentAt', ${now.toISOString()}::text)`,
      })
      .where(
        and(
          eq(appointments.id, id),
          sql`${appointments.metadata} ->> 'reminderSentAt' is null`,
        ),
      )
      .returning({ id: appointments.id });
    return rows.length > 0;
  }

  private async unclaim(id: string) {
    await this.db
      .update(appointments)
      .set({ metadata: sql`${appointments.metadata} - 'reminderSentAt'` })
      .where(eq(appointments.id, id));
  }
}

/** "Lekki studio, 12 Admiralty Way, Lagos", from whatever parts are set. */
function venue(
  name: string | null,
  addressLine: string | null,
  city: string | null,
): string | null {
  const parts = [name, addressLine, city].filter((p) => p?.trim());
  return parts.length ? parts.join(', ') : null;
}
