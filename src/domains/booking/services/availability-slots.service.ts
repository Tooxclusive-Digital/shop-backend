import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, inArray, gte, lt } from 'drizzle-orm';
import { fromZonedTime, toZonedTime } from 'date-fns-tz';
import { addMinutes } from 'date-fns';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  services,
  bookingResources,
  bookingWeeklyHours,
  bookingDateOverrides,
  appointments,
} from 'src/infrastructure/drizzle/schema';
import { BookingResourcesService } from './booking-resources.service';

export type AvailableSlot = {
  resourceId: string;
  startAt: string; // ISO, UTC
  endAt: string; // ISO, UTC
};

@Injectable()
export class AvailabilitySlotsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly resourcesService: BookingResourcesService,
  ) {}

  // Slot cadence within a working window. Fixed at 30 minutes regardless
  // of service duration, matching common booking-tool UX (Calendly-style)
  // rather than stepping by the service's own duration — keeps start
  // times predictable (on the hour/half-hour) across services of
  // different lengths.
  private static readonly SLOT_STEP_MINUTES = 30;

  /**
   * Available slots for a single (service, date) across all capable
   * resources. `date` is a "YYYY-MM-DD" wall-clock date interpreted in
   * each resource's own timezone (a store with one resource/timezone is
   * the common case; a multi-resource store may see the same calendar
   * date span slightly different UTC windows per resource).
   */
  async getAvailableSlots(
    companyId: string,
    storeId: string,
    serviceId: string,
    date: string,
  ): Promise<AvailableSlot[]> {
    const service = await this.db.query.services.findFirst({
      where: and(
        eq(services.companyId, companyId),
        eq(services.storeId, storeId),
        eq(services.id, serviceId),
      ),
    });

    if (!service) throw new NotFoundException('Service not found');
    if (!service.isBookableOnline) return [];

    const resourceIds = await this.resourcesService.listCapableOfService(
      companyId,
      storeId,
      serviceId,
    );
    if (!resourceIds.length) return [];

    const resources = await this.db
      .select()
      .from(bookingResources)
      .where(
        and(
          inArray(bookingResources.id, resourceIds),
          eq(bookingResources.isActive, true),
        ),
      )
      .execute();

    const allSlots: AvailableSlot[] = [];

    for (const resource of resources) {
      const slots = await this.getSlotsForResource(resource, service, date);
      allSlots.push(...slots);
    }

    return allSlots.sort((a, b) => a.startAt.localeCompare(b.startAt));
  }

  private async getSlotsForResource(
    resource: typeof bookingResources.$inferSelect,
    service: typeof services.$inferSelect,
    date: string,
  ): Promise<AvailableSlot[]> {
    const window = await this.resolveWorkingWindow(
      resource.id,
      resource.timezone,
      date,
    );
    if (!window) return [];

    const totalMinutes =
      service.durationMinutes +
      service.bufferBeforeMinutes +
      service.bufferAfterMinutes;

    const candidates = this.generateCandidateStarts(
      date,
      resource.timezone,
      window.startTime,
      window.endTime,
      totalMinutes,
    );

    const filtered = this.filterByLeadAndAdvanceWindow(
      candidates,
      service.minLeadTimeHours,
      service.maxAdvanceDays,
    );
    if (!filtered.length) return [];

    const dayStart = fromZonedTime(`${date}T00:00:00`, resource.timezone);
    const dayEnd = addMinutes(dayStart, 24 * 60);

    const existing = await this.db
      .select({ startAt: appointments.startAt, endAt: appointments.endAt })
      .from(appointments)
      .where(
        and(
          eq(appointments.resourceId, resource.id),
          inArray(appointments.status, ['pending', 'confirmed']),
          gte(appointments.startAt, dayStart),
          lt(appointments.startAt, dayEnd),
        ),
      )
      .execute();

    return filtered
      .filter((candidateStart) => {
        const candidateEnd = addMinutes(candidateStart, totalMinutes);
        return !existing.some(
          (a) => candidateStart < a.endAt && candidateEnd > a.startAt,
        );
      })
      .map((start) => ({
        resourceId: resource.id,
        startAt: addMinutes(start, service.bufferBeforeMinutes).toISOString(),
        endAt: addMinutes(
          start,
          service.bufferBeforeMinutes + service.durationMinutes,
        ).toISOString(),
      }));
  }

  // Date override (closed / custom hours) takes priority; else fall back
  // to the resource's recurring weekly-hours row for that weekday. Split
  // shifts (multiple weekly-hours rows for the same day) are collapsed
  // to the widest single window here for simplicity — callers filtering
  // candidates against actual appointments still respects gaps correctly
  // since existing appointments are excluded per-slot regardless of the
  // window shape. (A future iteration could return multiple windows per
  // day instead of one.)
  private async resolveWorkingWindow(
    resourceId: string,
    timezone: string,
    date: string,
  ): Promise<{ startTime: string; endTime: string } | null> {
    const override = await this.db.query.bookingDateOverrides.findFirst({
      where: and(
        eq(bookingDateOverrides.resourceId, resourceId),
        eq(bookingDateOverrides.date, date),
      ),
    });

    if (override) {
      if (override.isClosed) return null;
      if (!override.startTime || !override.endTime) return null;
      return { startTime: override.startTime, endTime: override.endTime };
    }

    const dayOfWeek = toZonedTime(`${date}T12:00:00Z`, timezone).getDay();
    const weeklyRows = await this.db
      .select()
      .from(bookingWeeklyHours)
      .where(
        and(
          eq(bookingWeeklyHours.resourceId, resourceId),
          eq(bookingWeeklyHours.dayOfWeek, dayOfWeek),
          eq(bookingWeeklyHours.isActive, true),
        ),
      )
      .execute();

    if (!weeklyRows.length) return null;

    const startTime = weeklyRows.reduce(
      (min, r) => (r.startTime < min ? r.startTime : min),
      weeklyRows[0].startTime,
    );
    const endTime = weeklyRows.reduce(
      (max, r) => (r.endTime > max ? r.endTime : max),
      weeklyRows[0].endTime,
    );

    return { startTime, endTime };
  }

  private generateCandidateStarts(
    date: string,
    timezone: string,
    windowStart: string,
    windowEnd: string,
    totalMinutes: number,
  ): Date[] {
    // windowStart/windowEnd come from Postgres `time` columns as
    // "HH:mm:ss" already — do not append another ":00" (that produced an
    // invalid "...T09:00:00:00" string, silently zeroing every day's
    // candidate slots since Invalid Date <= Invalid Date is always false).
    const windowStartUtc = fromZonedTime(`${date}T${windowStart}`, timezone);
    const windowEndUtc = fromZonedTime(`${date}T${windowEnd}`, timezone);

    const candidates: Date[] = [];
    let cursor = windowStartUtc;

    while (addMinutes(cursor, totalMinutes) <= windowEndUtc) {
      candidates.push(cursor);
      cursor = addMinutes(cursor, AvailabilitySlotsService.SLOT_STEP_MINUTES);
    }

    return candidates;
  }

  private filterByLeadAndAdvanceWindow(
    candidates: Date[],
    minLeadTimeHours: number,
    maxAdvanceDays: number,
  ): Date[] {
    const now = new Date();
    const earliest = addMinutes(now, minLeadTimeHours * 60);
    const latest = addMinutes(now, maxAdvanceDays * 24 * 60);

    return candidates.filter((c) => c >= earliest && c <= latest);
  }
}
