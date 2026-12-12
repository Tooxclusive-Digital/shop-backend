import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';

// Orders that were paid for. Cancelled, refunded, void and unpaid ones
// (draft, pending_payment, pending_whatsapp) never count.
const PAID_STATUSES = sql`('paid', 'awaiting_dispatch', 'fulfilled', 'partially_refunded')`;

/**
 * "Bought by 120+ customers": how many customers have paid for a
 * product, for the Bought by plugin. Real orders only, never a typed-in
 * number; a sale with no customer (a walk-in at the till) counts as one
 * buyer.
 */
@Injectable()
export class BoughtByService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly companySettings: CompanySettingsService,
  ) {}

  /**
   * The rounded count to show (120 for 127, 1200 for 1,249), or null
   * when the plugin is off or the product hasn't reached the minimum.
   * Rounded here, so the exact figure never leaves the server.
   */
  async forProduct(
    companyId: string,
    productId: string,
    storeId: string | null | undefined,
  ) {
    // On for the company and the product's store, with that store's
    // minimum (10, 25, 50 or 100; see PLUGIN_REGISTRY.bought_by).
    const plugin = await this.companySettings.pluginForStore(
      companyId,
      'bought_by',
      storeId,
    );
    if (!plugin.enabled) return null;
    const min = plugin.minimum ?? 10;
    const buyers = await this.cache.getOrSetVersioned(
      companyId,
      ['bought-by', productId],
      async () => {
        const res = await this.db.execute<{ buyers: number }>(sql`
            SELECT count(DISTINCT coalesce(o.customer_id, o.id))::int AS buyers
            FROM order_items oi
            JOIN orders o ON o.id = oi.order_id
            WHERE oi.company_id = ${companyId}
              AND oi.product_id = ${productId}
              AND o.status IN ${PAID_STATUSES}
          `);
        return Number(res.rows[0]?.buyers ?? 0);
      },
      { ttlSeconds: 3600 },
    );
    if (buyers < min) return null;
    return roundDown(buyers);
  }
}

/** 127 → 120, 1,249 → 1,200, 23,456 → 23,000. */
export function roundDown(n: number) {
  const step = n < 1000 ? 10 : n < 10_000 ? 100 : 1000;
  return Math.floor(n / step) * step;
}
