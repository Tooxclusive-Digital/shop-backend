import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  inventoryItems,
  inventoryLocations,
  products,
  productVariants,
} from 'src/infrastructure/drizzle/schema';
import {
  OnlineOriginCandidate,
  OnlineOriginChoice,
  planHolds,
  rankOnlineOrigins,
} from '../online-origin';
import { mostAcrossLocations, StockByLocation } from '../online-stock';

type StockLine = { variantId: string; quantity: number };

/** One line per variant: two of a bundle's picks can be the same variant. */
function addedUp(lines: StockLine[]): StockLine[] {
  const byVariant = new Map<string, number>();
  for (const l of lines) {
    byVariant.set(l.variantId, (byVariant.get(l.variantId) ?? 0) + l.quantity);
  }
  return [...byVariant].map(([variantId, quantity]) => ({
    variantId,
    quantity,
  }));
}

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
  /**
   * The variant has `requiredQty` sellable at `locationId`, or at the
   * locations given between them (an online order gathers its lines where
   * it ships from, online-stock.ts).
   */
  async assertAvailable(
    companyId: string,
    locationId: string | string[],
    variantId: string,
    requiredQty: number,
  ) {
    const [variant] = await this.db
      .select({ productType: products.productType })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(
        and(
          eq(productVariants.companyId, companyId),
          eq(productVariants.id, variantId),
        ),
      )
      .execute();

    // A bundle's own variant is a placeholder: what a bundle takes is the
    // variants picked for it, checked by BundleAvailabilityService
    // .assertSelectionAvailable. Sold without picks, it can't be filled.
    if (variant?.productType === 'bundle') {
      throw new BadRequestException(
        'Choose the items in this bundle before adding it',
      );
    }

    const locationIds = Array.isArray(locationId) ? locationId : [locationId];
    const sellable = locationIds.length
      ? await this.sellableAt(this.db, companyId, locationIds, [variantId])
      : new Map<string, Map<string, number>>();
    let total = 0;
    for (const id of locationIds) {
      const have = sellable.get(id)?.get(variantId) ?? 0;
      // One location's oversold count doesn't eat another's stock.
      total += Array.isArray(locationId) ? Math.max(0, have) : have;
    }

    if (total < requiredQty) {
      throw new BadRequestException('Insufficient stock for selected item');
    }
  }

  /** Sellable stock (available − reserved − safety) per location, then
   * per variant, at these locations. */
  private async sellableAt(
    exec: db,
    companyId: string,
    locationIds: string[],
    variantIds: string[],
  ): Promise<Map<string, Map<string, number>>> {
    const sellable = new Map<string, Map<string, number>>();
    if (!locationIds.length || !variantIds.length) return sellable;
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
          inArray(inventoryItems.locationId, locationIds),
          inArray(inventoryItems.productVariantId, variantIds),
        ),
      )
      .execute();
    for (const r of rows) {
      const byVariant = sellable.get(r.locationId) ?? new Map();
      byVariant.set(
        r.variantId,
        (byVariant.get(r.variantId) ?? 0) +
          Number(r.available ?? 0) -
          Number(r.reserved ?? 0) -
          Number(r.safetyStock ?? 0),
      );
      sellable.set(r.locationId, byVariant);
    }
    return sellable;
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

    const sellable = await this.sellableAt(
      exec,
      companyId,
      locations.map((l) => l.id),
      [...required.keys()],
    );

    return (
      rankOnlineOrigins(locations, sellable, required, destinationState)[0] ??
      null
    );
  }

  /**
   * Where an order shipping from `origin` holds its stock: `origin` holds
   * what it has, and the rest is held at the store's other online
   * locations for the merchant to bring there (planHolds). `short` is what
   * they don't have between them. `items` are stock effects, bundles
   * already expanded.
   */
  async planHoldsAt(
    companyId: string,
    storeId: string,
    origin: string,
    items: { variantId: string; quantity: number }[],
    exec: db = this.db,
    opts: { onlyOrigin?: boolean } = {},
  ) {
    // A till sale takes its stock off the till's own shelf.
    const online = opts.onlyOrigin
      ? []
      : await this.getOnlineLocations(companyId, storeId, exec);
    let candidates = online;
    if (!online.some((l) => l.id === origin)) {
      // A pickup point, or a location switched off for online orders:
      // still where it ships from, the others bring the rest.
      const [row] = await exec
        .select({
          id: inventoryLocations.id,
          type: inventoryLocations.type,
          region: inventoryLocations.region,
        })
        .from(inventoryLocations)
        .where(
          and(
            eq(inventoryLocations.companyId, companyId),
            eq(inventoryLocations.id, origin),
          ),
        )
        .limit(1)
        .execute();
      candidates = [row ?? { id: origin, type: '', region: null }, ...online];
    }

    const required = new Map<string, number>();
    for (const it of items) {
      required.set(
        it.variantId,
        (required.get(it.variantId) ?? 0) + it.quantity,
      );
    }
    const sellable = await this.sellableAt(
      exec,
      companyId,
      candidates.map((c) => c.id),
      [...required.keys()],
    );
    return planHolds(origin, candidates, sellable, required);
  }

  /**
   * The most of each variant that one order can take from `locationIds`
   * between them: its sellable stock at them added up (online-stock.ts),
   * since checkout gathers what the shipping location lacks. A bundle
   * counts in whole bundles. Every variant asked about is in the result,
   * 0 when none of these locations has it.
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
    return this.mostOneOrderCanMake(
      companyId,
      new Map(
        ids.map((id) => [
          id,
          components.get(id) ?? [{ variantId: id, quantity: 1 }],
        ]),
      ),
      locationIds,
    );
  }

  /**
   * The same for things made of several variants, such as a bundle line's
   * picks: how many whole ones an order can take. `partsByKey` is what one
   * of each takes, under any key; every key is in the result.
   */
  async mostOneOrderCanMake(
    companyId: string,
    partsByKey: Map<string, StockLine[]>,
    locationIds: string[],
  ): Promise<Map<string, number>> {
    const most = new Map([...partsByKey.keys()].map((key) => [key, 0]));
    const partIds = [
      ...new Set([...partsByKey.values()].flat().map((p) => p.variantId)),
    ];
    if (!partIds.length || !locationIds.length) return most;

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

    for (const [key, parts] of partsByKey) {
      most.set(key, mostAcrossLocations(addedUp(parts), stock, locationIds));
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

    for (const r of typeRows) {
      if (r.productType !== 'bundle') continue;
      components.set(r.variantId, []);
    }
    // Bundles carry their picks on the order or cart line (metadata
    // .bundleSelections); their own variant has no parts of its own.
    return components;
  }
}
