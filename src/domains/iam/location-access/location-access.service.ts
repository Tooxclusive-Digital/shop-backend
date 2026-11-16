// location-access.service.ts
import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { userLocations } from 'src/infrastructure/drizzle/schema';
import { ALL_LOCATIONS_PERMISSION } from 'src/domains/auth/services/user-locations.service';
import { isLegacyApp } from 'src/infrastructure/app-version/app-version';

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
   * for locations.all, and for an app that doesn't send its version
   * (1.1.1 and the POS app, see isLegacyApp), which can't show the
   * refusal. The Expo app from 2.0.0 is checked as the admin is.
   */
  async assertCanActAt(
    person: Person,
    userAgent: string | undefined,
    ...locationIds: (string | null | undefined)[]
  ) {
    if (isLegacyApp(userAgent)) return;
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
