import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { TrackJob } from 'src/infrastructure/schedule/track-job';
import { and, eq, inArray, lte, ne, or, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  cartItems,
  carts,
  products,
  stores,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { CartTotalsService } from './cart-totals.service';

/** Someone may still be filling a basket touched more recently than this. */
const LEAVE_ALONE_MS = 60 * 60 * 1000;

/** The cart's store is one of our demo shops, where nothing is really sold. */
export const inDemoShop = sql<boolean>`(
  ${stores.showsSamples}
  OR EXISTS (SELECT 1 FROM storefront_themes t WHERE t.sample_store_id = ${stores.id})
)`;

/**
 * Baskets can be filled with samples, though they can't be checked out. Once
 * a night the samples come out again: in a merchant's shop the products lent
 * to it, and in our demo shops everything. A merchant's own products stay.
 */
@Injectable()
export class SampleBasketCronService {
  private readonly logger = new Logger(SampleBasketCronService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly totals: CartTotalsService,
  ) {}

  @Cron('40 3 * * *', { timeZone: 'Africa/Lagos' })
  @TrackJob('sample-baskets')
  async run(): Promise<void> {
    try {
      const cleared = await this.clearSamples();
      if (cleared)
        this.logger.log(`[SampleBaskets] Cleared ${cleared} baskets`);
    } catch (err: any) {
      this.logger.error(`[SampleBaskets] Failed: ${err?.message}`, err?.stack);
    }
  }

  /** Returns how many baskets had samples taken out. */
  async clearSamples(now = new Date()): Promise<number> {
    const lines = await this.db
      .select({
        id: cartItems.id,
        cartId: carts.id,
        companyId: carts.companyId,
        storeId: carts.storeId,
      })
      .from(cartItems)
      .innerJoin(carts, eq(carts.id, cartItems.cartId))
      .innerJoin(products, eq(products.id, cartItems.productId))
      .innerJoin(stores, eq(stores.id, carts.storeId))
      .where(
        and(
          eq(carts.channel, 'online'),
          // Never a basket that became an order.
          inArray(carts.status, ['active', 'abandoned']),
          lte(carts.lastActivityAt, new Date(now.getTime() - LEAVE_ALONE_MS)),
          or(ne(products.storeId, carts.storeId), inDemoShop),
        ),
      )
      .execute();
    if (!lines.length) return 0;

    await this.db
      .delete(cartItems)
      .where(
        inArray(
          cartItems.id,
          lines.map((l) => l.id),
        ),
      )
      .execute();

    // Before the totals are read back, or they'd come from the old basket.
    const companies = new Set(lines.map((l) => l.companyId));
    for (const id of companies) await this.cache.bumpCompanyVersion(id);

    const baskets = new Map(lines.map((l) => [l.cartId, l]));
    for (const { cartId, companyId, storeId } of baskets.values()) {
      try {
        await this.totals.recalculateTotals(
          companyId,
          storeId,
          cartId,
          undefined,
          undefined,
          { reason: 'CLEAR_SAMPLES' },
        );
      } catch (err: any) {
        // One basket's total must not stop the rest; it is worked out again
        // on the next change to it.
        this.logger.warn(
          `[SampleBaskets] Could not total cart ${cartId}: ${err?.message}`,
        );
      }
    }
    for (const id of companies) await this.cache.bumpCompanyVersion(id);
    return baskets.size;
  }
}
