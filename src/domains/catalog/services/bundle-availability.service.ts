import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { BEST_SHOP_SELLABLE } from 'src/domains/commerce/inventory/best-shop-stock';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  bundleComponents,
  bundleSettings,
  inventoryItems,
  productOptions,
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
import {
  normaliseBundleSelections,
  normaliseOptionName,
  type NormalisedBundleSelection,
} from '../utils/bundle-selections';

/** What a listing card needs to show a bundle: price and stock. */
export type BundleListingSummary = {
  /**
   * Cheapest and dearest combination of the items' variants, before and
   * after the bundle's price rule. Null for a bundle with fewer than two
   * items, which can't be sold.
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

export type BundlePriceMode = 'discount' | 'fixed';

/** How a bundle is put together and priced, from bundle_components/_settings. */
export type BundleRules = {
  components: {
    componentProductId: string;
    quantity: number;
    /** Null offers every active variant. */
    allowedVariantIds: string[] | null;
  }[];
  discountPercent: number;
  priceMode: BundlePriceMode;
  fixedPrice: number | null;
  /** Normalised option names picked once for the whole bundle. */
  sharedOptions: string[];
};

/** A bundle needs at least two items before it can be sold. */
export const MIN_BUNDLE_ITEMS = 2;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Reads bundle_settings into rules, defaulting a missing row to 0% off. */
export function bundleSettingsOf(
  s:
    | {
        discountPercent?: string | number | null;
        priceMode?: string | null;
        fixedPrice?: string | number | null;
        sharedOptions?: string[] | null;
      }
    | null
    | undefined,
): Omit<BundleRules, 'components'> {
  const fixedPrice =
    s?.fixedPrice != null && s.fixedPrice !== '' ? Number(s.fixedPrice) : null;
  return {
    discountPercent: Number(s?.discountPercent ?? 0),
    priceMode:
      s?.priceMode === 'fixed' && fixedPrice != null ? 'fixed' : 'discount',
    fixedPrice,
    sharedOptions: Array.from(
      new Set(
        (s?.sharedOptions ?? []).map(normaliseOptionName).filter(Boolean),
      ),
    ),
  };
}

/** The bundle price for one unit, given what its picks cost separately. */
export function bundleUnitPrice(
  rules: Pick<BundleRules, 'priceMode' | 'fixedPrice' | 'discountPercent'>,
  separately: number,
): number {
  if (rules.priceMode === 'fixed' && rules.fixedPrice != null) {
    return round2(rules.fixedPrice);
  }
  return round2(separately * (1 - rules.discountPercent / 100));
}

/** Keeps the variants a bundle item offers: all, or its allowed list. */
export function offeredBy(allowed: string[] | null | undefined) {
  if (!allowed || !allowed.length) return () => true;
  const set = new Set(allowed);
  return (v: { id: string }) => set.has(v.id);
}

const effectivePriceOf = (v: {
  regularPrice: string | number | null;
  salePrice: string | number | null;
  saleStartAt: Date | null;
  saleEndAt: Date | null;
}) =>
  getEffectivePrice({
    regularPrice: v.regularPrice as any,
    salePrice: v.salePrice as any,
    saleStartAt: v.saleStartAt,
    saleEndAt: v.saleEndAt,
  });

/**
 * Bundles: a bundle is its own product whose items (bundle_components) are
 * whole products. The shopper picks a variant of each item — one per unit
 * when an item is ×2 or more — from the variants the merchant offers, with
 * shared options (Size) picked once for every item. The price is the picks'
 * prices less the bundle discount, or one fixed price for the set. Stock is
 * never stored: it comes from the picked variants' own stock.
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

  /** The bundle's items, in order, and its price rule. */
  async loadRules(
    companyId: string,
    bundleProductId: string,
  ): Promise<BundleRules> {
    const [rows, settings] = await Promise.all([
      this.db
        .select({
          componentProductId: bundleComponents.componentProductId,
          quantity: bundleComponents.quantity,
          allowedVariantIds: bundleComponents.allowedVariantIds,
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

    return {
      components: rows.map((r) => ({
        componentProductId: r.componentProductId,
        quantity: Number(r.quantity) || 1,
        allowedVariantIds: r.allowedVariantIds?.length
          ? r.allowedVariantIds
          : null,
      })),
      ...bundleSettingsOf(settings),
    };
  }

  /** Whole bundles one online shop can make up right now. */
  async getAvailabilityForOne(
    companyId: string,
    bundleProductId: string,
  ): Promise<number> {
    const summaries = await this.getListingSummaries(companyId, [
      bundleProductId,
    ]);
    return summaries.get(bundleProductId)?.stock ?? 0;
  }

  /**
   * Price and stock for every bundle among `productIds`, for listing cards.
   *
   * A bundle's own product row has a placeholder variant with no price and
   * no inventory, so listings — which price and stock a product from its
   * own variants — showed every bundle as ₦0.00 and sold out. Here both
   * come from the items inside instead: the price range across the variants
   * each item offers (after the bundle's price rule), and how many whole
   * bundles their stock covers at the store's online-fulfilment location.
   * A bundle with fewer than two items reads as sold out.
   *
   * Ids that aren't bundles are ignored, so a listing can pass all of its
   * ids. Queries: 1 when none are bundles, otherwise a handful regardless
   * of how many bundles or items there are.
   */
  async getListingSummaries(
    companyId: string,
    productIds: string[],
    /** Count stock at these locations (a till's shop) instead of online. */
    opts: { locationIds?: string[] } = {},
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
          allowedVariantIds: bundleComponents.allowedVariantIds,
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
        .select()
        .from(bundleSettings)
        .where(inArray(bundleSettings.bundleProductId, bundleIds))
        .execute(),
    ]);

    const componentsByBundle = new Map<string, typeof componentRows>();
    for (const c of componentRows) {
      const list = componentsByBundle.get(c.bundleProductId);
      if (list) list.push(c);
      else componentsByBundle.set(c.bundleProductId, [c]);
    }

    // Fewer than two items: nothing to sell.
    for (const id of bundleIds) {
      if ((componentsByBundle.get(id)?.length ?? 0) < MIN_BUNDLE_ITEMS) {
        summaries.set(id, { price: null, stock: 0 });
        componentsByBundle.delete(id);
      }
    }
    if (!componentsByBundle.size) return summaries;

    const componentProductIds = Array.from(
      new Set(
        [...componentsByBundle.values()]
          .flat()
          .map((r) => r.componentProductId),
      ),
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
        [...componentsByBundle.keys()].map(
          (id) => storeByBundle.get(id) ?? null,
        ),
      ),
    );
    const stockByStore = new Map<string | null, Map<string, number>>();
    for (const storeId of storeIds) {
      const locationIds = opts.locationIds?.length
        ? opts.locationIds
        : storeId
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
    const settingsByBundle = new Map(
      settingsRows.map((r) => [r.bundleProductId, bundleSettingsOf(r)]),
    );

    for (const [bundleId, components] of componentsByBundle) {
      const stock = stockByStore.get(storeByBundle.get(bundleId) ?? null);
      const rules = settingsByBundle.get(bundleId) ?? bundleSettingsOf(null);

      let regularMin = 0;
      let regularMax = 0;
      let bundles = Infinity;

      for (const c of components) {
        const quantity = Number(c.quantity) || 1;
        const options = (
          variantsByProduct.get(c.componentProductId) ?? []
        ).filter(offeredBy(c.allowedVariantIds));
        if (!options.length) {
          // An item with nothing to sell makes the bundle unsellable.
          bundles = 0;
          continue;
        }
        const prices = options.map(effectivePriceOf);
        regularMin += Math.min(...prices) * quantity;
        regularMax += Math.max(...prices) * quantity;

        // Each unit of the item can be any variant it offers, so the item
        // covers as many bundles as its variants' stock adds up to.
        const units = options.reduce(
          (sum, v) => sum + Math.max(0, stock?.get(v.id) ?? 0),
          0,
        );
        bundles = Math.min(bundles, Math.floor(units / quantity));
      }

      const min = bundleUnitPrice(rules, regularMin);
      const max = bundleUnitPrice(rules, regularMax);
      summaries.set(bundleId, {
        price: {
          regularMin: round2(regularMin),
          regularMax: round2(regularMax),
          min,
          max,
          discountPercent:
            rules.priceMode === 'fixed'
              ? regularMin > 0
                ? Math.max(0, round2((1 - min / regularMin) * 100))
                : 0
              : rules.discountPercent,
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
    const stockByVariantId = await this.sellableStockByVariant(
      companyId,
      onlineLocationIds,
      variantIds,
    );
    for (const p of productsWithVariants) {
      for (const v of p.variants ?? []) {
        v.stock = stockByVariantId.get(v.id) ?? 0;
      }
    }
  }

  async getBundleDetailBySlug(companyId: string, slug: string) {
    const bundle = await this.db.query.products.findFirst({
      where: and(eq(products.companyId, companyId), eq(products.slug, slug)),
      columns: { id: true },
    });
    if (!bundle) throw new NotFoundException('Bundle not found');
    return this.getBundleDetail(companyId, bundle.id);
  }

  /**
   * Full bundle detail for the storefront and the tills: each item's own
   * attributes[]/variations[] (the normal-product mapper), narrowed to the
   * variants it offers, plus the price rule, the shared options and a
   * min/max price across every combination — valid to compute per item
   * since pricing is additive across items. A bundle with fewer than two
   * items comes back with no components, which clients show as not
   * available.
   */
  async getBundleDetail(
    companyId: string,
    bundleProductId: string,
    /** Count stock at these locations (a till's shop) instead of online. */
    opts: { locationIds?: string[] } = {},
  ) {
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

    const rules = await this.loadRules(companyId, bundleProductId);
    const base = {
      id: bundle.id,
      name: bundle.name,
      slug: bundle.slug,
      discountPercent: rules.discountPercent,
      priceMode: rules.priceMode,
      fixedPrice: rules.fixedPrice,
    };

    if (rules.components.length < MIN_BUNDLE_ITEMS) {
      return {
        ...base,
        sharedOptions: [] as { key: string; name: string }[],
        priceRange: { min: 0, max: 0 },
        valueTotal: 0,
        components: [] as unknown[],
      };
    }

    const componentProductIds = rules.components.map(
      (r) => r.componentProductId,
    );

    const componentProducts = (await this.db.query.products.findMany({
      where: (f, { and: qAnd, eq: qEq, inArray: qInArray }) =>
        qAnd(qEq(f.companyId, companyId), qInArray(f.id, componentProductIds)),
      with: {
        variants: { with: { image: true } },
        // Colour and its photos come along: this feeds mapProductAttributes,
        // which emits optionSwatches and optionImages, and without the join
        // every bundle item would report no swatches or colour galleries.
        options: {
          with: {
            values: {
              with: { color: true, images: { with: { image: true } } },
            },
          },
        },
        defaultImage: true,
      },
    })) as unknown as (ProductWithRelations & { variants?: any[] })[];

    const stockLocationIds = opts.locationIds?.length
      ? opts.locationIds
      : await this.resolveOnlineLocationIds(
          companyId,
          bundle.storeId as string,
        );
    await this.attachVariantStock(
      companyId,
      stockLocationIds,
      componentProducts,
    );

    const productById = new Map(componentProducts.map((p) => [p.id, p]));
    const sharedNames = new Map<string, string>();

    let minTotal = 0;
    let maxTotal = 0;

    const components = rules.components
      .map((row) => {
        const product = productById.get(row.componentProductId);
        if (!product) return null;

        const offered = offeredBy(row.allowedVariantIds);
        const activeVariants = (product.variants ?? []).filter(
          (v: any) => v.isActive !== false && !v.deletedAt && offered(v),
        );

        // Only the option values some offered variant has: a bundle that
        // offers Queen only shouldn't show King.
        const attributes = mapProductAttributes(product).map((attr, idx) => {
          const key = `option${idx + 1}`;
          const present = new Set(
            activeVariants
              .map((v: any) =>
                String(v[key] ?? '')
                  .trim()
                  .toLowerCase(),
              )
              .filter(Boolean),
          );
          const keep = (value: string) =>
            present.has(String(value).trim().toLowerCase());
          if (!attr.options.some(keep)) return attr;
          const shared = rules.sharedOptions.includes(
            normaliseOptionName(attr.name),
          );
          if (shared && !sharedNames.has(normaliseOptionName(attr.name))) {
            sharedNames.set(normaliseOptionName(attr.name), attr.name);
          }
          return {
            ...attr,
            options: attr.options.filter(keep),
            optionSwatches: attr.optionSwatches.filter((o) => keep(o.value)),
            optionImages: attr.optionImages.filter((o) => keep(o.value)),
          };
        });
        const variations = activeVariants.map((v: any) =>
          mapVariantToWooLike(v, product),
        );

        const prices = activeVariants.map((v: any) => effectivePriceOf(v));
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

    return {
      ...base,
      sharedOptions: rules.sharedOptions
        .filter((key) => sharedNames.has(key))
        .map((key) => ({ key, name: sharedNames.get(key)! })),
      priceRange: {
        min: bundleUnitPrice(rules, minTotal),
        max: bundleUnitPrice(rules, maxTotal),
      },
      valueTotal: round2(maxTotal),
      components,
    };
  }

  /**
   * Checks a shopper's picks against the bundle: every item picked for
   * exactly its quantity, each pick an active variant of that item that
   * the bundle offers, and shared options (Size) the same on every item.
   * Returns the picks normalised to one entry per item and variant.
   */
  async resolveSelections(
    companyId: string,
    bundleProductId: string,
    selections: BundleComponentSelection[],
  ) {
    const rules = await this.loadRules(companyId, bundleProductId);
    if (rules.components.length < MIN_BUNDLE_ITEMS) {
      throw new BadRequestException('This bundle has no items to sell yet');
    }

    const picks = normaliseBundleSelections(rules.components, selections);
    const variantIds = Array.from(new Set(picks.map((s) => s.variantId)));
    const variants = await this.db.query.productVariants.findMany({
      where: (f, { and: qAnd, eq: qEq, inArray: qInArray }) =>
        qAnd(qEq(f.companyId, companyId), qInArray(f.id, variantIds)),
    });
    const variantById = new Map(variants.map((v) => [v.id, v]));
    const ruleByItem = new Map(
      rules.components.map((c) => [c.componentProductId, c]),
    );

    for (const sel of picks) {
      const variant = variantById.get(sel.variantId);
      if (!variant || variant.productId !== sel.componentProductId) {
        throw new BadRequestException(
          'A selected variant does not belong to its stated component product',
        );
      }
      if (variant.isActive === false || (variant as any).deletedAt) {
        throw new BadRequestException(
          'One of the options picked is no longer sold',
        );
      }
      if (
        !offeredBy(ruleByItem.get(sel.componentProductId)?.allowedVariantIds)({
          id: String(variant.id),
        })
      ) {
        throw new BadRequestException(
          'One of the options picked is not offered in this bundle',
        );
      }
    }

    if (rules.sharedOptions.length) {
      await this.assertSharedOptions(rules.sharedOptions, picks, variantById);
    }

    return { rules, selections: picks, variantById };
  }

  /** Every item with a shared option (Size) must be picked with the same value. */
  private async assertSharedOptions(
    shared: string[],
    picks: NormalisedBundleSelection[],
    variantById: Map<string, any>,
  ) {
    const productIds = Array.from(
      new Set(picks.map((p) => p.componentProductId)),
    );
    const optionRows = await this.db
      .select({
        productId: productOptions.productId,
        name: productOptions.name,
        position: productOptions.position,
      })
      .from(productOptions)
      .where(
        and(
          inArray(productOptions.productId, productIds),
          isNull(productOptions.deletedAt),
        ),
      )
      .execute();

    const optionsByProduct = new Map<
      string,
      { name: string; position: number }[]
    >();
    for (const o of optionRows) {
      const list = optionsByProduct.get(o.productId) ?? [];
      list.push({ name: o.name, position: o.position ?? 0 });
      optionsByProduct.set(o.productId, list);
    }

    for (const key of shared) {
      let seen: string | null = null;
      let label = key;
      for (const pick of picks) {
        const opts = (optionsByProduct.get(pick.componentProductId) ?? [])
          .slice()
          .sort((a, b) => a.position - b.position);
        const idx = opts.findIndex((o) => normaliseOptionName(o.name) === key);
        if (idx < 0) continue;
        label = opts[idx].name;
        const value = String(
          variantById.get(pick.variantId)?.[`option${idx + 1}`] ?? '',
        )
          .trim()
          .toLowerCase();
        if (seen === null) seen = value;
        else if (value !== seen) {
          throw new BadRequestException(
            `Pick the same ${label} for every item in this bundle`,
          );
        }
      }
    }
  }

  /**
   * What a bundle line records about its picks, so orders, invoices and
   * packing can say what's inside without a live lookup: each item's name,
   * the variant's title, options and SKU, and units per bundle. Also the
   * bundle's unit cost when every pick has a cost price.
   */
  async describePicks(companyId: string, picks: NormalisedBundleSelection[]) {
    const variantIds = Array.from(new Set(picks.map((p) => p.variantId)));
    const productIds = Array.from(
      new Set(picks.map((p) => p.componentProductId)),
    );
    const [variants, items, optionRows] = await Promise.all([
      this.db.query.productVariants.findMany({
        where: (f, { and: qAnd, eq: qEq, inArray: qInArray }) =>
          qAnd(qEq(f.companyId, companyId), qInArray(f.id, variantIds)),
      }),
      this.db.query.products.findMany({
        where: (f, { and: qAnd, eq: qEq, inArray: qInArray }) =>
          qAnd(qEq(f.companyId, companyId), qInArray(f.id, productIds)),
        columns: { id: true, name: true, slug: true },
        with: { defaultImage: true },
      }),
      this.db
        .select({
          productId: productOptions.productId,
          name: productOptions.name,
          position: productOptions.position,
        })
        .from(productOptions)
        .where(
          and(
            inArray(productOptions.productId, productIds),
            isNull(productOptions.deletedAt),
          ),
        )
        .execute(),
    ]);
    const variantById = new Map(variants.map((v) => [v.id, v]));
    const itemById = new Map(items.map((p) => [p.id, p]));

    let unitCost: number | null = 0;
    const selections = picks.map((sel) => {
      const variant: any = variantById.get(sel.variantId);
      const item: any = itemById.get(sel.componentProductId);
      const opts = optionRows
        .filter((o) => o.productId === sel.componentProductId)
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
      const attributes: Record<string, string> = {};
      ['option1', 'option2', 'option3'].forEach((key, idx) => {
        if (variant?.[key])
          attributes[opts[idx]?.name ?? `Option ${idx + 1}`] = variant[key];
      });
      const cost =
        variant?.costPrice != null && variant.costPrice !== ''
          ? Number(variant.costPrice)
          : null;
      unitCost =
        unitCost != null && cost != null
          ? unitCost + cost * sel.quantity
          : null;
      return {
        componentProductId: sel.componentProductId,
        variantId: sel.variantId,
        quantity: sel.quantity,
        sku: variant?.sku ?? null,
        componentName: item?.name ?? null,
        componentSlug: item?.slug ?? null,
        componentImage: item?.defaultImage?.url ?? null,
        variantTitle: variant?.title ?? null,
        attributes,
      };
    });

    return { selections, unitCost: unitCost != null ? round2(unitCost) : null };
  }

  /**
   * The bundle price for one unit of these picks: their prices less the
   * bundle discount, or the bundle's fixed price.
   */
  async computeSelectionPrice(
    companyId: string,
    bundleProductId: string,
    selections: BundleComponentSelection[],
  ): Promise<number> {
    const {
      rules,
      selections: picks,
      variantById,
    } = await this.resolveSelections(companyId, bundleProductId, selections);

    let separately = 0;
    for (const sel of picks) {
      separately +=
        effectivePriceOf(variantById.get(sel.variantId) as any) * sel.quantity;
    }
    return bundleUnitPrice(rules, separately);
  }

  /**
   * Validates the picks (resolveSelections), then checks real sellable stock
   * at the location for `bundleQty` bundles — summed per variant, since two
   * units of an item can be the same variant — using the same available −
   * reserved − safetyStock formula used everywhere else. Returns the
   * normalised picks.
   */
  async assertSelectionAvailable(
    companyId: string,
    locationId: string,
    bundleProductId: string,
    selections: BundleComponentSelection[],
    bundleQty: number,
  ): Promise<NormalisedBundleSelection[]> {
    const { selections: picks } = await this.resolveSelections(
      companyId,
      bundleProductId,
      selections,
    );

    const required = new Map<string, number>();
    for (const sel of picks) {
      required.set(
        sel.variantId,
        (required.get(sel.variantId) ?? 0) + sel.quantity * bundleQty,
      );
    }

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
          inArray(inventoryItems.productVariantId, [...required.keys()]),
        ),
      )
      .execute();
    const stockByVariant = new Map(stockRows.map((r) => [r.variantId, r]));

    for (const [variantId, need] of required) {
      const row = stockByVariant.get(variantId);
      const sellable =
        Number(row?.available ?? 0) -
        Number(row?.reserved ?? 0) -
        Number(row?.safetyStock ?? 0);
      if (sellable < need) {
        throw new BadRequestException(
          'Insufficient stock for one or more bundle selections',
        );
      }
    }

    return picks;
  }
}
