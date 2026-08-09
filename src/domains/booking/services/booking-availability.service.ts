import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  bookingResources,
  bookingWeeklyHours,
  bookingDateOverrides,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { SetWeeklyHoursInput } from '../input/set-weekly-hours.type';
import { CreateDateOverrideInput } from '../input/create-date-override.type';

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

@Injectable()
export class BookingAvailabilityService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
  ) {}

  private async assertResourceBelongsToCompany(
    companyId: string,
    resourceId: string,
  ) {
    const resource = await this.db.query.bookingResources.findFirst({
      where: and(
        eq(bookingResources.companyId, companyId),
        eq(bookingResources.id, resourceId),
      ),
      columns: { id: true },
    });

    if (!resource) throw new NotFoundException('Resource not found');
  }

  private validateSlot(startTime: string, endTime: string, dayOfWeek: number) {
    if (!TIME_RE.test(startTime) || !TIME_RE.test(endTime)) {
      throw new BadRequestException('Times must be in HH:mm 24-hour format');
    }
    if (startTime >= endTime) {
      throw new BadRequestException('startTime must be before endTime');
    }
    if (dayOfWeek < 0 || dayOfWeek > 6) {
      throw new BadRequestException('dayOfWeek must be between 0 and 6');
    }
  }

  // ----------------- Weekly hours -----------------

  async getWeeklyHours(companyId: string, resourceId: string) {
    await this.assertResourceBelongsToCompany(companyId, resourceId);

    return this.db
      .select()
      .from(bookingWeeklyHours)
      .where(eq(bookingWeeklyHours.resourceId, resourceId))
      .orderBy(bookingWeeklyHours.dayOfWeek, bookingWeeklyHours.startTime)
      .execute();
  }

  // Fully replaces the resource's weekly schedule — simpler and less
  // error-prone than incremental add/remove for a small, bounded list.
  async setWeeklyHours(
    companyId: string,
    resourceId: string,
    dto: SetWeeklyHoursInput,
  ) {
    await this.assertResourceBelongsToCompany(companyId, resourceId);

    for (const slot of dto.slots) {
      this.validateSlot(slot.startTime, slot.endTime, slot.dayOfWeek);
    }

    // Guard against overlapping slots on the same day within the payload
    // itself (e.g. two shifts on Monday that overlap) — the DB unique
    // index only catches exact-duplicate (day, startTime), not overlaps.
    const byDay = new Map<number, typeof dto.slots>();
    for (const slot of dto.slots) {
      const list = byDay.get(slot.dayOfWeek) ?? [];
      list.push(slot);
      byDay.set(slot.dayOfWeek, list);
    }
    for (const [, slots] of byDay) {
      const sorted = [...slots].sort((a, b) =>
        a.startTime.localeCompare(b.startTime),
      );
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i].startTime < sorted[i - 1].endTime) {
          throw new BadRequestException(
            'Weekly hours slots for the same day must not overlap',
          );
        }
      }
    }

    return this.db.transaction(async (tx) => {
      await tx
        .delete(bookingWeeklyHours)
        .where(eq(bookingWeeklyHours.resourceId, resourceId))
        .execute();

      if (!dto.slots.length) return [];

      const inserted = await tx
        .insert(bookingWeeklyHours)
        .values(
          dto.slots.map((s) => ({
            resourceId,
            dayOfWeek: s.dayOfWeek,
            startTime: s.startTime,
            endTime: s.endTime,
            isActive: s.isActive ?? true,
          })),
        )
        .returning()
        .execute();

      await this.cache.bumpCompanyVersion(companyId);
      return inserted;
    });
  }

  // ----------------- Date overrides -----------------

  async listDateOverrides(companyId: string, resourceId: string) {
    await this.assertResourceBelongsToCompany(companyId, resourceId);

    return this.db
      .select()
      .from(bookingDateOverrides)
      .where(eq(bookingDateOverrides.resourceId, resourceId))
      .orderBy(bookingDateOverrides.date)
      .execute();
  }

  async createDateOverride(
    companyId: string,
    resourceId: string,
    dto: CreateDateOverrideInput,
  ) {
    await this.assertResourceBelongsToCompany(companyId, resourceId);

    const isClosed = dto.isClosed ?? true;

    if (!isClosed) {
      if (!dto.startTime || !dto.endTime) {
        throw new BadRequestException(
          'startTime and endTime are required when isClosed is false',
        );
      }
      this.validateSlot(dto.startTime, dto.endTime, 0);
    }

    const existing = await this.db.query.bookingDateOverrides.findFirst({
      where: and(
        eq(bookingDateOverrides.resourceId, resourceId),
        eq(bookingDateOverrides.date, dto.date),
      ),
      columns: { id: true },
    });

    if (existing) {
      throw new BadRequestException('An override already exists for this date');
    }

    const [created] = await this.db
      .insert(bookingDateOverrides)
      .values({
        resourceId,
        date: dto.date,
        isClosed,
        startTime: isClosed ? null : dto.startTime,
        endTime: isClosed ? null : dto.endTime,
        reason: dto.reason ?? null,
      })
      .returning()
      .execute();

    await this.cache.bumpCompanyVersion(companyId);
    return created;
  }

  async deleteDateOverride(
    companyId: string,
    resourceId: string,
    overrideId: string,
  ) {
    await this.assertResourceBelongsToCompany(companyId, resourceId);

    const [deleted] = await this.db
      .delete(bookingDateOverrides)
      .where(
        and(
          eq(bookingDateOverrides.id, overrideId),
          eq(bookingDateOverrides.resourceId, resourceId),
        ),
      )
      .returning()
      .execute();

    if (!deleted) throw new NotFoundException('Date override not found');

    await this.cache.bumpCompanyVersion(companyId);
    return { success: true };
  }
}
