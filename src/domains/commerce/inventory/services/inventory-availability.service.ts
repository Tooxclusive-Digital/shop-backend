import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  inventoryItems,
  inventoryLocations,
  products,
  productVariants,
  bundleItems,
} from 'src/infrastructure/drizzle/schema';
import {
  OnlineOriginCandidate,
  OnlineOriginChoice,
  rankOnlineOrigins,
} from '../online-origin';
import { mostFromOneLocation, StockByLocation } from '../best-shop-stock';

type StockLine = { variantId: string; quantity: number };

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
   * This store's locations that online orders can ship from, oldest
   * first. Empty when the merchant has switched every one off.
   */
  async getOnlineLocations(
    companyId: string,
    storeId: string,
    exec: db = this.db,
  ): Promise<OnlineOriginCandidate[]> {
    return exec
      .select({
        id: inventoryLocations.id,
        type: inventoryLocations.type,
        region: inventoryLocations.region,
      })
      .from(inventoryLocations)
      .where(
        and(
          eq(inventoryLocations.companyId, companyId),
          eq(inventoryLocations.storeId, storeId),
          eq(inventoryLocations.isActive, true),
          eq(inventoryLocations.fulfillsOnlineOrders, true),
          isNull(inventoryLocations.deletedAt),
        ),
      )
      .orderBy(asc(inventoryLocations.createdAt))
      .execute();
  }

  /**
   * The same locations, warehouse first: what the storefront counts as
   * stock, and what a cart checks against before there's an address.
   */
  async getOnlineLocationIds(
    companyId: string,
    storeId: string,
  ): Promise<string[]> {
    const locations = await this.getOnlineLocations(companyId, storeId);
    return rankOnlineOrigins(locations, new Map(), new Map()).map(
      (c) => c.locationId,
    );
  }

  /**
   * Where an online order ships from: the best of this store's online
   * locations for these items and this destination (see
   * rankOnlineOrigins). `items` are stock effects, bundles already
   * expanded. Null when the store has no online location.
   */
  async pickOnlineOrigin(
    companyId: string,
    storeId: string,
    items: { variantId: string; quantity: number }[],
    destinationState?: string | null,
    exec: db = this.db,
  ): Promise<OnlineOriginChoice | null> {
    const locations = await this.getOnlineLocations(companyId, storeId, exec);
    if (!locations.length) return null;

    const required = new Map<string, number>();
    for (const it of items) {
      required.set(
        it.variantId,
        (required.get(it.variantId) ?? 0) + it.quantity,
      );
    }

    const sellable = new Map<string, Map<string, number>>();
    if (required.size > 0) {
      const rows = await exec
        .select({
          locationId: inventoryItems.locationId,
          variantId: inventoryItems.productVariantId,
          available: inventoryItems.available,
          reserved: inventoryItems.reserved,
          safetyStock: inventoryItems.safetyStock,
        })
        .from(inventoryItems)
        .where(
          and(
            eq(inventoryItems.companyId, companyId),
            inArray(
              inventoryItems.locationId,
              locations.map((l) => l.id),
            ),
            inArray(inventoryItems.productVariantId, [...required.keys()]),
          ),
        )
        .execute();

      for (const r of rows) {
        const byVariant = sellable.get(r.locationId) ?? new Map();
        byVariant.set(
          r.variantId,
          Number(r.available ?? 0) -
            Number(r.reserved ?? 0) -
            Number(r.safetyStock ?? 0),
        );
        sellable.set(r.locationId, byVariant);
      }
    }

    return (
      rankOnlineOrigins(locations, sellable, required, destinationState)[0] ??
      null
    );
  }

  /**
   * The most of each variant that one order can take from a single one of
   * `locationIds`: its sellable stock at the best of them
   * (best-shop-stock.ts). A bundle counts in whole bundles, its components
   * all from that one location. Every variant asked about is in the
   * result, 0 when none of these locations has it.
   */
  async mostOneOrderCanTake(
    companyId: string,
    variantIds: string[],
    locationIds: string[],
  ): Promise<Map<string, number>> {
    const ids = [...new Set(variantIds.filter(Boolean))];
    const most = new Map(ids.map((id) => [id, 0]));
    if (!ids.length || !locationIds.length) return most;

    const components = await this.bundleComponentsByVariant(companyId, ids);
    const partsOf = (id: string): StockLine[] =>
      components.get(id) ?? [{ variantId: id, quantity: 1 }];
    const partIds = [
      ...new Set(ids.flatMap((id) => partsOf(id).map((p) => p.variantId))),
    ];
    if (!partIds.length) return most;

    const rows = await this.db
      .select({
        locationId: inventoryItems.locationId,
        variantId: inventoryItems.productVariantId,
        available: inventoryItems.available,
        reserved: inventoryItems.reserved,
        safetyStock: inventoryItems.safetyStock,
      })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.companyId, companyId),
          inArray(inventoryItems.locationId, locationIds),
          inArray(inventoryItems.productVariantId, partIds),
        ),
      )
      .execute();

    const stock: StockByLocation = new Map();
    for (const r of rows) {
      const at = stock.get(r.locationId) ?? new Map<string, number>();
      at.set(
        r.variantId,
        Number(r.available ?? 0) -
          Number(r.reserved ?? 0) -
          Number(r.safetyStock ?? 0),
      );
      stock.set(r.locationId, at);
    }

    for (const id of ids) {
      most.set(id, mostFromOneLocation(partsOf(id), stock, locationIds));
    }
    return most;
  }

  /**
   * The same at this store's online shops: the most one online order can
   * take of each variant. 0 throughout when no location ships online.
   */
  async mostOneOnlineOrderCanTake(
    companyId: string,
    storeId: string,
    variantIds: string[],
  ): Promise<Map<string, number>> {
    return this.mostOneOrderCanTake(
      companyId,
      variantIds,
      await this.getOnlineLocationIds(companyId, storeId),
    );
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
    items: StockLine[],
  ): Promise<StockLine[]> {
    if (!items.length) return items;

    const components = await this.bundleComponentsByVariant(
      companyId,
      items.map((i) => i.variantId),
    );
    if (components.size === 0) return items;

    const expanded: StockLine[] = [];
    for (const item of items) {
      const parts = components.get(item.variantId);
      if (!parts) {
        expanded.push(item);
        continue;
      }
      for (const c of parts) {
        expanded.push({
          variantId: c.variantId,
          quantity: c.quantity * item.quantity,
        });
      }
    }

    return expanded;
  }

  /**
   * One unit's components, for each of these variants that is a bundle's
   * own variant (a bundle with none configured has an empty list). Plain
   * variants aren't in the map. One query, two when any is a bundle.
   */
  private async bundleComponentsByVariant(
    companyId: string,
    variantIds: string[],
  ): Promise<Map<string, StockLine[]>> {
    const components = new Map<string, StockLine[]>();
    if (!variantIds.length) return components;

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

    const variantsByBundle = new Map<string, string[]>();
    for (const r of typeRows) {
      if (r.productType !== 'bundle') continue;
      components.set(r.variantId, []);
      variantsByBundle.set(r.productId, [
        ...(variantsByBundle.get(r.productId) ?? []),
        r.variantId,
      ]);
    }
    if (variantsByBundle.size === 0) return components;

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
          inArray(bundleItems.bundleProductId, [...variantsByBundle.keys()]),
        ),
      )
      .execute();

    for (const c of componentRows) {
      for (const variantId of variantsByBundle.get(c.bundleProductId) ?? []) {
        components.get(variantId)!.push({
          variantId: c.componentVariantId,
          quantity: c.quantity,
        });
      }
    }
    return components;
  }
}
