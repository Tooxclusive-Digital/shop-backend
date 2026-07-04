import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  inventoryItems,
  inventoryLocations,
  products,
  productVariants,
  bundleItems,
} from 'src/infrastructure/drizzle/schema';

@Injectable()
export class InventoryAvailabilityService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  /**
   * HARD check — used by Cart & Checkout.
   *
   * Bundle-aware: a bundle's own variant has no real inventory row (its
   * "stock" is derived from its components), so this joins in product_type
   * up front — one query for the common (non-bundle) case, same as before —
   * and only pays 2 extra queries when the variant actually is a bundle,
   * regardless of how many components it has.
   */
  async assertAvailable(
    companyId: string,
    locationId: string,
    variantId: string,
    requiredQty: number,
  ) {
    const [row] = await this.db
      .select({
        available: inventoryItems.available,
        reserved: inventoryItems.reserved,
        safetyStock: inventoryItems.safetyStock,
        productType: products.productType,
        productId: productVariants.productId,
      })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .leftJoin(
        inventoryItems,
        and(
          eq(inventoryItems.productVariantId, productVariants.id),
          eq(inventoryItems.locationId, locationId),
          eq(inventoryItems.companyId, companyId),
        ),
      )
      .where(
        and(
          eq(productVariants.companyId, companyId),
          eq(productVariants.id, variantId),
        ),
      )
      .execute();

    if (row?.productType === 'bundle') {
      await this.assertBundleAvailable(
        companyId,
        locationId,
        row.productId,
        requiredQty,
      );
      return;
    }

    const sellable =
      Number(row?.available ?? 0) -
      Number(row?.reserved ?? 0) -
      Number(row?.safetyStock ?? 0);

    if (sellable < requiredQty) {
      throw new BadRequestException('Insufficient stock for selected item');
    }
  }

  /**
   * Bundle stock is derived from its components — checked at the same
   * location a regular variant would be. Two queries regardless of how
   * many components the bundle has (no N+1).
   */
  private async assertBundleAvailable(
    companyId: string,
    locationId: string,
    bundleProductId: string,
    requiredQty: number,
  ) {
    const components = await this.db
      .select({
        componentVariantId: bundleItems.componentVariantId,
        quantity: bundleItems.quantity,
      })
      .from(bundleItems)
      .where(
        and(
          eq(bundleItems.companyId, companyId),
          eq(bundleItems.bundleProductId, bundleProductId),
        ),
      )
      .execute();

    if (!components.length) {
      throw new BadRequestException('This bundle has no components configured');
    }

    const componentVariantIds = components.map((c) => c.componentVariantId);

    const stockRows = await this.db
      .select({
        productVariantId: inventoryItems.productVariantId,
        available: inventoryItems.available,
        reserved: inventoryItems.reserved,
        safetyStock: inventoryItems.safetyStock,
      })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.companyId, companyId),
          eq(inventoryItems.locationId, locationId),
          inArray(inventoryItems.productVariantId, componentVariantIds),
        ),
      )
      .execute();

    const byVariant = new Map(stockRows.map((r) => [r.productVariantId, r]));

    for (const c of components) {
      const row = byVariant.get(c.componentVariantId);
      const sellable =
        Number(row?.available ?? 0) -
        Number(row?.reserved ?? 0) -
        Number(row?.safetyStock ?? 0);

      if (sellable < requiredQty * c.quantity) {
        throw new BadRequestException('Insufficient stock for selected item');
      }
    }
  }

  /**
   * Used by Cart (online channel)
   */
  async getWarehouseLocationId(companyId: string, storeId: string) {
    const warehouse = await this.db.query.inventoryLocations.findFirst({
      where: and(
        eq(inventoryLocations.companyId, companyId),
        eq(inventoryLocations.storeId, storeId),
        eq(inventoryLocations.type, 'warehouse'),
        eq(inventoryLocations.isActive, true),
      ),
    });

    if (!warehouse) {
      throw new BadRequestException('Warehouse location not configured');
    }

    return warehouse.id;
  }

  /**
   * Expands any bundle variantIds in `items` into their component
   * {variantId, quantity} pairs. Two extra queries total when at least one
   * bundle is present (regardless of cart size or component count), one
   * extra query when none are — never N+1.
   *
   * Public: also used by CartTotalsService's origin-location resolution,
   * which otherwise sees a bundle's own (inventory-less) variant and can
   * never find a location that "stocks" it.
   */
  async expandBundleItems(
    companyId: string,
    items: { variantId: string; quantity: number }[],
  ): Promise<{ variantId: string; quantity: number }[]> {
    if (!items.length) return items;

    const variantIds = items.map((i) => i.variantId);

    const typeRows = await this.db
      .select({
        variantId: productVariants.id,
        productId: productVariants.productId,
        productType: products.productType,
      })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(
        and(
          eq(productVariants.companyId, companyId),
          inArray(productVariants.id, variantIds),
        ),
      )
      .execute();

    const bundleProductIdByVariant = new Map<string, string>();
    for (const r of typeRows) {
      if (r.productType === 'bundle') {
        bundleProductIdByVariant.set(r.variantId, r.productId);
      }
    }

    if (bundleProductIdByVariant.size === 0) return items;

    const bundleProductIds = Array.from(
      new Set(bundleProductIdByVariant.values()),
    );

    const componentRows = await this.db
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

    const componentsByBundle = new Map<string, typeof componentRows>();
    for (const c of componentRows) {
      const list = componentsByBundle.get(c.bundleProductId);
      if (list) list.push(c);
      else componentsByBundle.set(c.bundleProductId, [c]);
    }

    const expanded: { variantId: string; quantity: number }[] = [];
    for (const item of items) {
      const bundleProductId = bundleProductIdByVariant.get(item.variantId);
      if (!bundleProductId) {
        expanded.push(item);
        continue;
      }
      for (const c of componentsByBundle.get(bundleProductId) ?? []) {
        expanded.push({
          variantId: c.componentVariantId,
          quantity: c.quantity * item.quantity,
        });
      }
    }

    return expanded;
  }

  /**
   * Used when cart has multiple items (origin resolution)
   */
  async resolveBestOrigin(
    companyId: string,
    items: { variantId: string; quantity: number }[],
  ): Promise<string | null> {
    if (!items.length) return null;

    const expandedItems = await this.expandBundleItems(companyId, items);
    const variantIds = expandedItems.map((i) => i.variantId);

    const rows = await this.db
      .select({
        locationId: inventoryItems.locationId,
        variantId: inventoryItems.productVariantId,
        available: inventoryItems.available,
        reserved: inventoryItems.reserved,
        safetyStock: inventoryItems.safetyStock,
      })
      .from(inventoryItems)
      .innerJoin(
        inventoryLocations,
        eq(inventoryLocations.id, inventoryItems.locationId),
      )
      .where(
        and(
          eq(inventoryItems.companyId, companyId),
          inArray(inventoryItems.productVariantId, variantIds),
          eq(inventoryLocations.type, 'warehouse'),
          eq(inventoryLocations.isActive, true),
        ),
      )
      .execute();

    const byLocation = new Map<string, Map<string, number>>();

    for (const r of rows) {
      const sellable =
        Number(r.available ?? 0) -
        Number(r.reserved ?? 0) -
        Number(r.safetyStock ?? 0);

      if (!byLocation.has(r.locationId)) {
        byLocation.set(r.locationId, new Map());
      }

      byLocation.get(r.locationId)!.set(r.variantId, sellable);
    }

    for (const [locationId, stock] of byLocation.entries()) {
      const ok = expandedItems.every(
        (i) => (stock.get(i.variantId) ?? 0) >= i.quantity,
      );
      if (ok) return locationId;
    }

    return null;
  }
}
