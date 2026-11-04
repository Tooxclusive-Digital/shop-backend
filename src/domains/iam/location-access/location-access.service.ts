// location-access.service.ts
import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { userLocations } from 'src/infrastructure/drizzle/schema';
import { ALL_LOCATIONS_PERMISSION } from 'src/domains/auth/services/user-locations.service';

type Person = { id: string; permissions?: string[] };

/**
 * Where a person may act: sell at the till, send an order out, adjust or
 * move stock, restock a return. Only at locations they're assigned to
 * (docs/location-access/plan.md, step 5).
 */
@Injectable()
export class LocationAccessService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  /**
   * Refuses when any of the locations isn't one of the person's. Passes
   * for locations.all, and for the Expo app (no "Mozilla/" in its
   * User-Agent, as in backend #179) until its next release can show the
   * refusal.
   */
  async assertCanActAt(
    person: Person,
    userAgent: string | undefined,
    ...locationIds: (string | null | undefined)[]
  ) {
    if (!userAgent?.includes('Mozilla/')) return;
    if (person.permissions?.includes(ALL_LOCATIONS_PERMISSION)) return;

    const ids = [...new Set(locationIds.filter((id): id is string => !!id))];
    if (!ids.length) return;

    const rows = await this.db
      .select({ locationId: userLocations.locationId })
      .from(userLocations)
      .where(
        and(
          eq(userLocations.userId, person.id),
          inArray(userLocations.locationId, ids),
        ),
      )
      .execute();

    if (rows.length !== ids.length) {
      throw new ForbiddenException(
        'You can only do that at one of your locations.',
      );
    }
  }
}
