import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  BEST_SHOP_SELLABLE,
  mostFromOneLocation,
  type StockByLocation,
} from 'src/domains/commerce/inventory/best-shop-stock';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  bundleItems,
  bundleComponents,
  bundleSettings,
  inventoryItems,
  products,
  productVariants,
} from 'src/infrastructure/drizzle/schema';
import {
  mapProductAttributes,
  mapVariantToWooLike,
  type ProductWithRelations,
} from '../mappers/product.mapper';
import { getEffectivePrice } from '../utils/pricing';
import { InventoryAvailabilityService } from 'src/domains/commerce/inventory/services/inventory-availability.service';
import { BundleComponentSelection } from '../input/bundle-component-selection.type';
import { applyBundleListingSummaries } from '../mappers/bundle-listing.mapper';

/** What a listing card needs to show a bundle: price and stock. */
export type BundleListingSummary = {
  /**
   * Cheapest and dearest combination of the items' variants, before and
   * after the bundle discount. Null for a fixed (legacy) bundle, whose own
   * variant carries its price — the listing's price is already right.
   */
  price: {
    regularMin: number;
    regularMax: number;
    min: number;
    max: number;
    discountPercent: number;
  } | null;
  /** Whole bundles sellable right now. */
  stock: number;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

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
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly inventoryAvailability: InventoryAvailabilityService,
  ) {}

  // Mirrors ProductsService.resolveOnlineLocationIds: storefront stock/price
  // must reflect what online checkout can actually fulfil from (the
  // locations that ship online orders), never a company-wide sum. Empty
  // means no location filter, so browsing a bundle still works for a store
  // with every location switched off.
  private async resolveOnlineLocationIds(
    companyId: string,
    storeId: string,
  ): Promise<string[]> {
    return this.inventoryAvailability.getOnlineLocationIds(companyId, storeId);
  }

  /**
   * How many of each fixed bundle one online order can take: the whole
   * bundles one of its store's online shops can make up from its own
   * stock, at the best such shop. An order ships from one shop, and the
   * cart checks the components there (InventoryAvailabilityService
   * .assertAvailable), so stock added up across shops promised bundles
   * that couldn't be sent (best-shop-stock.ts).
   */
  async getAvailability(
    companyId: string,
    bundleProductIds: string[],
  ): Promise<Record<string, number>> {
    if (bundleProductIds.length === 0) return {};

    // 1) All components for every requested bundle, and each bundle's
    // store, in one round trip.
    const [items, bundleRows] = await Promise.all([
      this.db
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
        .execute(),
      this.db
        .select({ id: products.id, storeId: products.storeId })
        .from(products)
        .where(
          and(
            eq(products.companyId, companyId),
            inArray(products.id, bundleProductIds),
          ),
        )
        .execute(),
    ]);

    const result: Record<string, number> = Object.fromEntries(
      bundleProductIds.map((id) => [id, 0]),
    );

    if (items.length === 0) return result;

    // 2) The shops each store ships online orders from. A store with none
    // switched on counts every location, so browsing still works (as
    // resolveOnlineLocationIds says).
    const storeByBundle = new Map(bundleRows.map((r) => [r.id, r.storeId]));
    const shopsByStore = new Map<string | null, string[]>();
    for (const storeId of new Set(storeByBundle.values())) {
      shopsByStore.set(
        storeId ?? null,
        storeId ? await this.resolveOnlineLocationIds(companyId, storeId) : [],
      );
    }
    const anyLocation = [...shopsByStore.values()].some((ids) => !ids.length);
    const shopIds = [...new Set([...shopsByStore.values()].flat())];

    // 3) Sellable stock per shop for every component, in one query.
    const componentVariantIds = Array.from(
      new Set(items.map((i) => i.componentVariantId)),
    );
    const stockRows = await this.db
      .select({
        locationId: inventoryItems.locationId,
        productVariantId: inventoryItems.productVariantId,
        sellable: sql<number>`${inventoryItems.available} - ${inventoryItems.reserved} - ${inventoryItems.safetyStock}`,
      })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.companyId, companyId),
          inArray(inventoryItems.productVariantId, componentVariantIds),
          anyLocation ? undefined : inArray(inventoryItems.locationId, shopIds),
        ),
      )
      .execute();

    const stock: StockByLocation = new Map();
    for (const r of stockRows) {
      const at = stock.get(r.locationId) ?? new Map<string, number>();
      at.set(r.productVariantId, Number(r.sellable ?? 0));
      stock.set(r.locationId, at);
    }

    // 4) Per bundle, the best shop's whole bundles.
    const itemsByBundle = new Map<string, typeof items>();
    for (const item of items) {
      const list = itemsByBundle.get(item.bundleProductId);
      if (list) list.push(item);
      else itemsByBundle.set(item.bundleProductId, [item]);
    }

    for (const bundleProductId of bundleProductIds) {
      const components = itemsByBundle.get(bundleProductId);
      if (!components?.length) continue;
      const shops =
        shopsByStore.get(storeByBundle.get(bundleProductId) ?? null) ?? [];
      result[bundleProductId] = mostFromOneLocation(
        components.map((c) => ({
          variantId: c.componentVariantId,
          quantity: c.quantity,
        })),
        stock,
        shops.length ? shops : stock.keys(),
      );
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

  /**
   * Price and stock for every bundle among `productIds`, for listing cards.
   *
   * A bundle's own product row has a placeholder variant with no price and
   * no inventory, so listings — which price and stock a product from its
   * own variants — showed every bundle as ₦0.00 and sold out. Here both
   * come from the items inside instead: the price range across their
   * variants (less the bundle discount), and how many whole bundles their
   * stock covers at the store's online-fulfilment location.
   *
   * Ids that aren't bundles are ignored, so a listing can pass all of its
   * ids. Queries: 1 when none are bundles, otherwise a handful regardless
   * of how many bundles or items there are.
   */
  async getListingSummaries(
    companyId: string,
    productIds: string[],
  ): Promise<Map<string, BundleListingSummary>> {
    const summaries = new Map<string, BundleListingSummary>();
    const ids = Array.from(new Set(productIds.filter(Boolean)));
    if (!ids.length) return summaries;

    const bundleRows = await this.db
      .select({ id: products.id, storeId: products.storeId })
      .from(products)
      .where(
        and(
          eq(products.companyId, companyId),
          inArray(products.id, ids),
          eq(products.productType, 'bundle'),
        ),
      )
      .execute();
    if (!bundleRows.length) return summaries;

    const bundleIds = bundleRows.map((r) => r.id);
    const [componentRows, settingsRows] = await Promise.all([
      this.db
        .select({
          bundleProductId: bundleComponents.bundleProductId,
          componentProductId: bundleComponents.componentProductId,
          quantity: bundleComponents.quantity,
        })
        .from(bundleComponents)
        .where(
          and(
            eq(bundleComponents.companyId, companyId),
            inArray(bundleComponents.bundleProductId, bundleIds),
          ),
        )
        .execute(),
      this.db
        .select({
          bundleProductId: bundleSettings.bundleProductId,
          discountPercent: bundleSettings.discountPercent,
        })
        .from(bundleSettings)
        .where(inArray(bundleSettings.bundleProductId, bundleIds))
        .execute(),
    ]);

    // Fixed bundles (fixed component variants, their own price) keep their
    // price; only their stock needs working out.
    const pickYourOwn = new Set(componentRows.map((r) => r.bundleProductId));
    const fixedIds = bundleIds.filter((id) => !pickYourOwn.has(id));
    if (fixedIds.length) {
      const available = await this.getAvailability(companyId, fixedIds);
      for (const id of fixedIds) {
        summaries.set(id, { price: null, stock: available[id] ?? 0 });
      }
    }
    if (!componentRows.length) return summaries;

    const componentProductIds = Array.from(
      new Set(componentRows.map((r) => r.componentProductId)),
    );
    const variants = await this.db
      .select({
        id: productVariants.id,
        productId: productVariants.productId,
        regularPrice: productVariants.regularPrice,
        salePrice: productVariants.salePrice,
        saleStartAt: productVariants.saleStartAt,
        saleEndAt: productVariants.saleEndAt,
      })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.companyId, companyId),
          inArray(productVariants.productId, componentProductIds),
          eq(productVariants.isActive, true),
          isNull(productVariants.deletedAt),
        ),
      )
      .execute();

    // Stock is counted where online orders ship from — per store, since a
    // listing can only hold one store's bundles in practice, but nothing
    // here assumes it.
    const storeByBundle = new Map(bundleRows.map((r) => [r.id, r.storeId]));
    const storeIds = Array.from(
      new Set(
        componentRows.map((r) => storeByBundle.get(r.bundleProductId) ?? null),
      ),
    );
    const stockByStore = new Map<string | null, Map<string, number>>();
    for (const storeId of storeIds) {
      const locationIds = storeId
        ? await this.resolveOnlineLocationIds(companyId, storeId)
        : [];
      stockByStore.set(
        storeId,
        await this.sellableStockByVariant(
          companyId,
          locationIds,
          variants.map((v) => v.id),
        ),
      );
    }

    const variantsByProduct = new Map<string, typeof variants>();
    for (const v of variants) {
      const list = variantsByProduct.get(v.productId);
      if (list) list.push(v);
      else variantsByProduct.set(v.productId, [v]);
    }
    const componentsByBundle = new Map<string, typeof componentRows>();
    for (const c of componentRows) {
      const list = componentsByBundle.get(c.bundleProductId);
      if (list) list.push(c);
      else componentsByBundle.set(c.bundleProductId, [c]);
    }
    const discountByBundle = new Map(
      settingsRows.map((r) => [r.bundleProductId, Number(r.discountPercent)]),
    );

    for (const [bundleId, components] of componentsByBundle) {
      const stock = stockByStore.get(storeByBundle.get(bundleId) ?? null);
      const discountPercent = discountByBundle.get(bundleId) ?? 0;

      let regularMin = 0;
      let regularMax = 0;
      let bundles = Infinity;

      for (const c of components) {
        const options = variantsByProduct.get(c.componentProductId) ?? [];
        if (!options.length) {
          // An item with nothing to sell makes the bundle unsellable.
          bundles = 0;
          continue;
        }
        const prices = options.map((v) =>
          getEffectivePrice({
            regularPrice: v.regularPrice,
            salePrice: v.salePrice,
            saleStartAt: v.saleStartAt,
            saleEndAt: v.saleEndAt,
          }),
        );
        regularMin += Math.min(...prices) * c.quantity;
        regularMax += Math.max(...prices) * c.quantity;

        // Each bundle takes `quantity` of ONE variant of this item, so the
        // item covers as many bundles as its variants can fill between them.
        const covered = options.reduce(
          (sum, v) => sum + Math.floor((stock?.get(v.id) ?? 0) / c.quantity),
          0,
        );
        bundles = Math.min(bundles, covered);
      }

      const multiplier = 1 - discountPercent / 100;
      summaries.set(bundleId, {
        price: {
          regularMin: round2(regularMin),
          regularMax: round2(regularMax),
          min: round2(regularMin * multiplier),
          max: round2(regularMax * multiplier),
          discountPercent,
        },
        stock: bundles === Infinity ? 0 : bundles,
      });
    }

    return summaries;
  }

  /**
   * A listing's items with any bundles given their real price and stock
   * (see getListingSummaries). `currency` is only resolved when the
   * listing actually holds a bundle.
   */
  async withBundleListingPrices<T extends { id: string | number }>(
    companyId: string,
    items: T[],
    currency: string | (() => Promise<string>),
  ): Promise<T[]> {
    const summaries = await this.getListingSummaries(
      companyId,
      items.map((i) => String(i.id)),
    );
    if (!summaries.size) return items;
    const code = typeof currency === 'string' ? currency : await currency();
    return applyBundleListingSummaries(items, summaries, code);
  }

  /** Sellable units per variant — available − reserved − safety stock, floored at 0. */
  private async sellableStockByVariant(
    companyId: string,
    locationIds: string[],
    variantIds: string[],
  ): Promise<Map<string, number>> {
    if (!variantIds.length) return new Map();
    const rows = await this.db
      .select({
        variantId: inventoryItems.productVariantId,
        stock: BEST_SHOP_SELLABLE,
      })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.companyId, companyId),
          inArray(inventoryItems.productVariantId, variantIds),
          locationIds.length
            ? inArray(inventoryItems.locationId, locationIds)
            : undefined,
        ),
      )
      .groupBy(inventoryItems.productVariantId)
      .execute();
    return new Map(rows.map((r) => [r.variantId, Number(r.stock ?? 0)]));
  }

  // ─────────────────────────────────────────────────────────────────────
  // Premium (mix-and-match) bundles — component is a whole PRODUCT, the
  // customer picks its variant on the storefront using the exact same
  // attributes[]/variations[] shape a normal variable product exposes.
  // ─────────────────────────────────────────────────────────────────────

  /**
   * Batch-fetches sellable stock (scoped to the online-fulfilment location)
   * for a set of variant ids, and attaches it as `.stock` on each variant —
   * mirroring what ProductsService.getProductWithRelationsBySlug does for a
   * normal PDP, so mapVariantToWooLike's stock_quantity/stock_status come
   * out consistent with the rest of the storefront.
   */
  private async attachVariantStock(
    companyId: string,
    onlineLocationIds: string[],
    productsWithVariants: (ProductWithRelations & {
      variants?: any[];
    })[],
  ) {
    const variantIds = productsWithVariants.flatMap((p) =>
      (p.variants ?? []).map((v) => v.id).filter(Boolean),
    );
    if (!variantIds.length) return;

    const stockRows = await this.db
      .select({
        variantId: inventoryItems.productVariantId,
        stock: BEST_SHOP_SELLABLE,
      })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.companyId, companyId),
          inArray(inventoryItems.productVariantId, variantIds),
          onlineLocationIds.length
            ? inArray(inventoryItems.locationId, onlineLocationIds)
            : undefined,
        ),
      )
      .groupBy(inventoryItems.productVariantId)
      .execute();

    const stockByVariantId = new Map(
      stockRows.map((r) => [r.variantId, Number(r.stock ?? 0)]),
    );

    for (const p of productsWithVariants) {
      for (const v of p.variants ?? []) {
        v.stock = stockByVariantId.get(v.id) ?? 0;
      }
    }
  }

  /**
   * Full bundle detail for the storefront: each component's own
   * attributes[]/variations[] (reusing the normal-product mapper), plus the
   * bundle's discount % and a min/max price range across every possible
   * variant combination — valid to compute as independent per-component
   * min/max since pricing is purely additive across components.
   */
  async getBundleDetailBySlug(companyId: string, slug: string) {
    const bundle = await this.db.query.products.findFirst({
      where: and(eq(products.companyId, companyId), eq(products.slug, slug)),
      columns: { id: true },
    });
    if (!bundle) throw new NotFoundException('Bundle not found');
    return this.getBundleDetail(companyId, bundle.id);
  }

  async getBundleDetail(companyId: string, bundleProductId: string) {
    const bundle = await this.db.query.products.findFirst({
      where: and(
        eq(products.companyId, companyId),
        eq(products.id, bundleProductId),
      ),
      columns: {
        id: true,
        name: true,
        slug: true,
        productType: true,
        storeId: true,
      },
    });

    if (!bundle) throw new NotFoundException('Bundle not found');
    if (bundle.productType !== 'bundle') {
      throw new BadRequestException('This product is not a bundle');
    }

    const [componentRows, settings] = await Promise.all([
      this.db
        .select({
          componentProductId: bundleComponents.componentProductId,
          quantity: bundleComponents.quantity,
          sortOrder: bundleComponents.sortOrder,
        })
        .from(bundleComponents)
        .where(
          and(
            eq(bundleComponents.companyId, companyId),
            eq(bundleComponents.bundleProductId, bundleProductId),
          ),
        )
        .orderBy(bundleComponents.sortOrder)
        .execute(),
      this.db.query.bundleSettings.findFirst({
        where: eq(bundleSettings.bundleProductId, bundleProductId),
      }),
    ]);

    const discountPercent = Number(settings?.discountPercent ?? 0);

    if (!componentRows.length) {
      return {
        id: bundle.id,
        name: bundle.name,
        slug: bundle.slug,
        discountPercent,
        priceRange: { min: 0, max: 0 },
        valueTotal: 0,
        components: [] as unknown[],
      };
    }

    const componentProductIds = componentRows.map((r) => r.componentProductId);

    const componentProducts = (await this.db.query.products.findMany({
      where: (f, { and: qAnd, eq: qEq, inArray: qInArray }) =>
        qAnd(qEq(f.companyId, companyId), qInArray(f.id, componentProductIds)),
      with: {
        variants: { with: { image: true } },
        // Colour comes along: this feeds mapProductAttributes, which
        // emits optionSwatches, and without the join every bundle
        // product would report no swatches at all.
        options: { with: { values: { with: { color: true } } } },
        defaultImage: true,
      },
    })) as unknown as (ProductWithRelations & { variants?: any[] })[];

    const onlineLocationIds = await this.resolveOnlineLocationIds(
      companyId,
      bundle.storeId as string,
    );
    await this.attachVariantStock(
      companyId,
      onlineLocationIds,
      componentProducts,
    );

    const productById = new Map(componentProducts.map((p) => [p.id, p]));

    let minTotal = 0;
    let maxTotal = 0;

    const components = componentRows
      .map((row) => {
        const product = productById.get(row.componentProductId);
        if (!product) return null;

        const activeVariants = (product.variants ?? []).filter(
          (v: any) => v.isActive !== false,
        );

        const attributes = mapProductAttributes(product);
        const variations = activeVariants.map((v: any) =>
          mapVariantToWooLike(v, product),
        );

        const prices = activeVariants.map((v: any) =>
          getEffectivePrice({
            regularPrice: v.regularPrice,
            salePrice: v.salePrice,
            saleStartAt: v.saleStartAt,
            saleEndAt: v.saleEndAt,
          }),
        );
        const minPrice = prices.length ? Math.min(...prices) : 0;
        const maxPrice = prices.length ? Math.max(...prices) : 0;

        minTotal += minPrice * row.quantity;
        maxTotal += maxPrice * row.quantity;

        const img = product.defaultImage;

        return {
          componentProductId: product.id,
          name: product.name,
          slug: product.slug,
          image: img
            ? { id: img.id, src: img.url ?? '', alt: img.altText ?? null }
            : null,
          quantity: row.quantity,
          attributes,
          variations,
        };
      })
      .filter((c): c is NonNullable<typeof c> => c !== null);

    const discountMultiplier = 1 - discountPercent / 100;

    return {
      id: bundle.id,
      name: bundle.name,
      slug: bundle.slug,
      discountPercent,
      priceRange: {
        min: Math.round(minTotal * discountMultiplier * 100) / 100,
        max: Math.round(maxTotal * discountMultiplier * 100) / 100,
      },
      valueTotal: Math.round(maxTotal * 100) / 100,
      components,
    };
  }

  /**
   * Sum of the customer's chosen component variant prices, minus the
   * bundle's discount % — the dynamic price for one bundle unit.
   */
  async computeSelectionPrice(
    companyId: string,
    bundleProductId: string,
    selections: BundleComponentSelection[],
  ): Promise<number> {
    const [componentRows, settings, variantRows] = await Promise.all([
      this.db
        .select({
          componentProductId: bundleComponents.componentProductId,
          quantity: bundleComponents.quantity,
        })
        .from(bundleComponents)
        .where(
          and(
            eq(bundleComponents.companyId, companyId),
            eq(bundleComponents.bundleProductId, bundleProductId),
          ),
        )
        .execute(),
      this.db.query.bundleSettings.findFirst({
        where: eq(bundleSettings.bundleProductId, bundleProductId),
      }),
      this.db.query.productVariants.findMany({
        where: (f, { and: qAnd, eq: qEq, inArray: qInArray }) =>
          qAnd(
            qEq(f.companyId, companyId),
            qInArray(
              f.id,
              selections.map((s) => s.variantId),
            ),
          ),
      }),
    ]);

    this.assertSelectionsMatchComponents(
      componentRows,
      selections,
      variantRows,
    );

    const quantityByComponent = new Map(
      componentRows.map((r) => [r.componentProductId, r.quantity]),
    );
    const variantById = new Map(variantRows.map((v) => [v.id, v]));

    let total = 0;
    for (const sel of selections) {
      const variant = variantById.get(sel.variantId)!;
      const qty = quantityByComponent.get(sel.componentProductId) ?? 1;
      total +=
        getEffectivePrice({
          regularPrice: variant.regularPrice,
          salePrice: variant.salePrice,
          saleStartAt: variant.saleStartAt,
          saleEndAt: variant.saleEndAt,
        }) * qty;
    }

    const discountPercent = Number(settings?.discountPercent ?? 0);
    return Math.round(total * (1 - discountPercent / 100) * 100) / 100;
  }

  /**
   * Validates that `selections` cover exactly the bundle's required
   * components (one variant each, belonging to the stated component
   * product), then checks real sellable stock for the requested bundle
   * quantity using the same available - reserved - safetyStock formula
   * used everywhere else in this codebase.
   */
  async assertSelectionAvailable(
    companyId: string,
    locationId: string,
    bundleProductId: string,
    selections: BundleComponentSelection[],
    bundleQty: number,
  ): Promise<void> {
    const componentRows = await this.db
      .select({
        componentProductId: bundleComponents.componentProductId,
        quantity: bundleComponents.quantity,
      })
      .from(bundleComponents)
      .where(
        and(
          eq(bundleComponents.companyId, companyId),
          eq(bundleComponents.bundleProductId, bundleProductId),
        ),
      )
      .execute();

    const variantRows = await this.db.query.productVariants.findMany({
      where: (f, { and: qAnd, eq: qEq, inArray: qInArray }) =>
        qAnd(
          qEq(f.companyId, companyId),
          qInArray(
            f.id,
            selections.map((s) => s.variantId),
          ),
        ),
    });

    this.assertSelectionsMatchComponents(
      componentRows,
      selections,
      variantRows,
    );

    const quantityByComponent = new Map(
      componentRows.map((r) => [r.componentProductId, r.quantity]),
    );

    const variantIds = selections.map((s) => s.variantId);
    const stockRows = await this.db
      .select({
        variantId: inventoryItems.productVariantId,
        available: inventoryItems.available,
        reserved: inventoryItems.reserved,
        safetyStock: inventoryItems.safetyStock,
      })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.companyId, companyId),
          eq(inventoryItems.locationId, locationId),
          inArray(inventoryItems.productVariantId, variantIds),
        ),
      )
      .execute();
    const stockByVariant = new Map(stockRows.map((r) => [r.variantId, r]));

    for (const sel of selections) {
      const row = stockByVariant.get(sel.variantId);
      const sellable =
        Number(row?.available ?? 0) -
        Number(row?.reserved ?? 0) -
        Number(row?.safetyStock ?? 0);

      const componentQty = quantityByComponent.get(sel.componentProductId) ?? 1;
      const required = bundleQty * componentQty;

      if (sellable < required) {
        throw new BadRequestException(
          'Insufficient stock for one or more bundle selections',
        );
      }
    }
  }

  private assertSelectionsMatchComponents(
    componentRows: { componentProductId: string }[],
    selections: BundleComponentSelection[],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    variantRows: any[],
  ) {
    if (selections.length !== componentRows.length) {
      throw new BadRequestException(
        'Selections must include exactly one variant per bundle component',
      );
    }

    const requiredComponentIds = new Set(
      componentRows.map((r) => r.componentProductId),
    );
    const selectedComponentIds = new Set(
      selections.map((s) => s.componentProductId),
    );
    if (
      requiredComponentIds.size !== selectedComponentIds.size ||
      ![...requiredComponentIds].every((id) => selectedComponentIds.has(id))
    ) {
      throw new BadRequestException(
        'Selections must cover every bundle component exactly once',
      );
    }

    const variantById = new Map(variantRows.map((v) => [v.id, v]));
    for (const sel of selections) {
      const variant = variantById.get(sel.variantId);
      if (!variant || variant.productId !== sel.componentProductId) {
        throw new BadRequestException(
          'A selected variant does not belong to its stated component product',
        );
      }
    }
  }
}
