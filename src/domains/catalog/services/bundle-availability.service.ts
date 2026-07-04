import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { bundleItems, inventoryItems } from 'src/infrastructure/drizzle/schema';

/**
 * Computes how many units of a bundle can actually be sold, derived live
 * from each component's real stock — never stored, so it can never drift
 * out of sync with the underlying inventory.
 *
 * Time/space: exactly 2 queries no matter how many bundles or components
 * are involved (no N+1), then O(total component rows) in-memory work.
 */
@Injectable()
export class BundleAvailabilityService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  async getAvailability(
    companyId: string,
    bundleProductIds: string[],
  ): Promise<Record<string, number>> {
    if (bundleProductIds.length === 0) return {};

    // 1) All components for every requested bundle, in one query.
    const items = await this.db
      .select({
        bundleProductId: bundleItems.bundleProductId,
        componentVariantId: bundleItems.componentVariantId,
        quantity: bundleItems.quantity,
      })
      .from(bundleItems)
      .where(
        and(
          eq(bundleItems.companyId, companyId),
          inArray(bundleItems.bundleProductId, bundleProductIds),
        ),
      )
      .execute();

    const result: Record<string, number> = Object.fromEntries(
      bundleProductIds.map((id) => [id, 0]),
    );

    if (items.length === 0) return result;

    const componentVariantIds = Array.from(
      new Set(items.map((i) => i.componentVariantId)),
    );

    // 2) Sellable stock for every component variant, summed across
    // locations, in one query.
    const stockRows = await this.db
      .select({
        productVariantId: inventoryItems.productVariantId,
        sellable: sql<string>`sum(${inventoryItems.available} - ${inventoryItems.reserved} - ${inventoryItems.safetyStock})`,
      })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.companyId, companyId),
          inArray(inventoryItems.productVariantId, componentVariantIds),
        ),
      )
      .groupBy(inventoryItems.productVariantId)
      .execute();

    const stockByVariant = new Map<string, number>(
      stockRows.map((r) => [r.productVariantId, Number(r.sellable ?? 0)]),
    );

    // 3) Group by bundle, then available = min over components of
    // floor(componentStock / componentQtyPerBundle). O(total item rows).
    const itemsByBundle = new Map<string, typeof items>();
    for (const item of items) {
      const list = itemsByBundle.get(item.bundleProductId);
      if (list) list.push(item);
      else itemsByBundle.set(item.bundleProductId, [item]);
    }

    for (const bundleProductId of bundleProductIds) {
      const components = itemsByBundle.get(bundleProductId);
      if (!components?.length) continue;

      let available = Infinity;
      for (const c of components) {
        const stock = stockByVariant.get(c.componentVariantId) ?? 0;
        const possible = Math.max(0, Math.floor(stock / c.quantity));
        available = Math.min(available, possible);
      }
      result[bundleProductId] = available === Infinity ? 0 : available;
    }

    return result;
  }

  async getAvailabilityForOne(
    companyId: string,
    bundleProductId: string,
  ): Promise<number> {
    const map = await this.getAvailability(companyId, [bundleProductId]);
    return map[bundleProductId] ?? 0;
  }
}
