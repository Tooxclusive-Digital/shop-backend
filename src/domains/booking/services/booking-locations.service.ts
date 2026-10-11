import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { bookingLocations } from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';

export type UpsertBookingLocationInput = {
  name?: string;
  addressLine?: string | null;
  city?: string | null;
  region?: string | null;
  postalCode?: string | null;
  country?: string | null;
  directions?: string | null;
};

/**
 * Where a merchant's bookings take place.
 *
 * Presented as a single address even though the table can hold several:
 * every merchant so far works from one place, and asking them to manage
 * a list — naming it, marking a default — is overhead for a form with
 * one row. The table keeps the shape so a salon with two branches needs
 * no migration later, only a different screen.
 */
@Injectable()
export class BookingLocationsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
  ) {}

  /** The store's location, or null when one has never been set. */
  async get(companyId: string, storeId: string) {
    const [row] = await this.db
      .select()
      .from(bookingLocations)
      .where(
        and(
          eq(bookingLocations.companyId, companyId),
          eq(bookingLocations.storeId, storeId),
          eq(bookingLocations.isActive, true),
          isNull(bookingLocations.deletedAt),
        ),
      )
      .limit(1);

    return row ?? null;
  }

  /**
   * Creates the row on first save, updates it thereafter.
   *
   * An upsert rather than separate create/update endpoints: the merchant
   * sees one form and does not know whether a row exists yet, so the API
   * should not make them say.
   */
  async upsert(
    companyId: string,
    storeId: string,
    input: UpsertBookingLocationInput,
  ) {
    const existing = await this.get(companyId, storeId);

    if (existing) {
      const [updated] = await this.db
        .update(bookingLocations)
        .set({ ...input, updatedAt: new Date() })
        .where(eq(bookingLocations.id, existing.id))
        .returning();
      // The storefront's booking profile shows this address.
      await this.cache.bumpCompanyVersion(companyId);
      return updated;
    }

    const [created] = await this.db
      .insert(bookingLocations)
      .values({
        companyId,
        storeId,
        // Named for the merchant's benefit only; harmless default until
        // multiple locations make naming meaningful.
        name: input.name?.trim() || 'Main location',
        addressLine: input.addressLine ?? null,
        city: input.city ?? null,
        region: input.region ?? null,
        postalCode: input.postalCode ?? null,
        country: input.country ?? null,
        directions: input.directions ?? null,
        isDefault: true,
      })
      .returning();

    await this.cache.bumpCompanyVersion(companyId);
    return created;
  }
}
