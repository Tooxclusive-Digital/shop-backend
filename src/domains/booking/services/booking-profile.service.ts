import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  bookingLocations,
  bookingResources,
  bookingResourceServices,
  bookingWeeklyHours,
  media,
  services,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';

export type StorefrontOpeningHours = {
  /** 0 = Sunday .. 6 = Saturday, as Date#getDay(). */
  dayOfWeek: number;
  /** "HH:MM", or null when the store is closed that day. */
  open: string | null;
  close: string | null;
};

export type StorefrontBookingProfile = {
  team: {
    id: string;
    name: string;
    role: string | null;
    avatarUrl: string | null;
    serviceIds: string[];
  }[];
  hours: StorefrontOpeningHours[];
  location: {
    name: string;
    addressLine: string | null;
    city: string | null;
    region: string | null;
    postalCode: string | null;
    country: string | null;
    directions: string | null;
  } | null;
  timezone: string | null;
};

const hhmm = (t: string) => t.slice(0, 5);

/**
 * Store opening hours from each staff member's weekly hours: a day opens at
 * the earliest start and closes at the latest end across everyone working
 * it. A day nobody works is closed.
 */
export function openingHours(
  rows: { dayOfWeek: number; startTime: string; endTime: string }[],
): StorefrontOpeningHours[] {
  return Array.from({ length: 7 }, (_, dayOfWeek) => {
    const day = rows.filter((r) => r.dayOfWeek === dayOfWeek);
    if (!day.length) return { dayOfWeek, open: null, close: null };
    const open = day.map((r) => hhmm(r.startTime)).sort()[0];
    const close = day
      .map((r) => hhmm(r.endTime))
      .sort()
      .at(-1)!;
    return { dayOfWeek, open, close };
  });
}

/**
 * What a booking theme shows about the business itself, beyond its
 * services: who works there, when it's open and where it is. One call, so
 * a homepage's team and "visit us" sections cost a single request.
 */
@Injectable()
export class BookingProfileService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
  ) {}

  async getStorefrontProfile(
    companyId: string,
    storeId: string,
  ): Promise<StorefrontBookingProfile> {
    return this.cache.getOrSetVersioned(
      companyId,
      ['booking', 'storefront-profile', storeId],
      () => this.load(companyId, storeId),
    );
  }

  private async load(
    companyId: string,
    storeId: string,
  ): Promise<StorefrontBookingProfile> {
    const resources = await this.db
      .select({
        id: bookingResources.id,
        name: bookingResources.name,
        role: bookingResources.role,
        avatarUrl: media.url,
        timezone: bookingResources.timezone,
      })
      .from(bookingResources)
      .leftJoin(
        media,
        and(
          eq(media.id, bookingResources.avatarMediaId),
          isNull(media.deletedAt),
        ),
      )
      .where(
        and(
          eq(bookingResources.companyId, companyId),
          eq(bookingResources.storeId, storeId),
          eq(bookingResources.isActive, true),
        ),
      )
      .orderBy(asc(bookingResources.name))
      .execute();

    const resourceIds = resources.map((r) => r.id);

    const [assignments, hours, [location]] = await Promise.all([
      resourceIds.length
        ? this.db
            .select({
              resourceId: bookingResourceServices.resourceId,
              serviceId: bookingResourceServices.serviceId,
            })
            .from(bookingResourceServices)
            .innerJoin(
              services,
              eq(services.id, bookingResourceServices.serviceId),
            )
            .where(
              and(
                inArray(bookingResourceServices.resourceId, resourceIds),
                eq(services.isActive, true),
                isNull(services.deletedAt),
              ),
            )
            .execute()
        : Promise.resolve([]),
      resourceIds.length
        ? this.db
            .select({
              dayOfWeek: bookingWeeklyHours.dayOfWeek,
              startTime: bookingWeeklyHours.startTime,
              endTime: bookingWeeklyHours.endTime,
            })
            .from(bookingWeeklyHours)
            .where(
              and(
                inArray(bookingWeeklyHours.resourceId, resourceIds),
                eq(bookingWeeklyHours.isActive, true),
              ),
            )
            .execute()
        : Promise.resolve([]),
      this.db
        .select({
          name: bookingLocations.name,
          addressLine: bookingLocations.addressLine,
          city: bookingLocations.city,
          region: bookingLocations.region,
          postalCode: bookingLocations.postalCode,
          country: bookingLocations.country,
          directions: bookingLocations.directions,
        })
        .from(bookingLocations)
        .where(
          and(
            eq(bookingLocations.companyId, companyId),
            eq(bookingLocations.storeId, storeId),
            eq(bookingLocations.isActive, true),
            isNull(bookingLocations.deletedAt),
          ),
        )
        .limit(1)
        .execute(),
    ]);

    const servicesByResource = new Map<string, string[]>();
    for (const a of assignments) {
      const list = servicesByResource.get(a.resourceId) ?? [];
      list.push(a.serviceId);
      servicesByResource.set(a.resourceId, list);
    }

    return {
      team: resources.map((r) => ({
        id: r.id,
        name: r.name,
        role: r.role ?? null,
        avatarUrl: r.avatarUrl ?? null,
        serviceIds: servicesByResource.get(r.id) ?? [],
      })),
      hours: openingHours(hours),
      location: location ?? null,
      timezone: resources[0]?.timezone ?? null,
    };
  }
}
