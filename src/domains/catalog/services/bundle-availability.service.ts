import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { ONLINE_SELLABLE } from 'src/domains/commerce/inventory/online-stock';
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
  choiceNames,
  normaliseBundleSelections,
  normaliseOptionName,
  type BundlePick,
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
    /** The bundle_components row: picks name the item by this. */
    slotId: string;
    /** The item's product, or its choice's first product. */
    componentProductId: string;
    /** The products a shopper may pick from: one, or the choice's. */
    productIds: string[];
    quantity: number;
    /** Null offers every active variant. */
    allowedVariantIds: string[] | null;
    label: string | null;
    choiceLabel: string | null;
  }[];
  discountPercent: number;
  priceMode: BundlePriceMode;
  fixedPrice: number | null;
  /** Normalised option names picked once for the whole bundle. */
  sharedOptions: string[];
};

/** A choice item's products, or its one product. */
const productsOf = (row: {
  componentProductId: string;
  choiceProductIds?: string[] | null;
}) =>
  row.choiceProductIds?.length
    ? row.choiceProductIds
    : [row.componentProductId];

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
 * whole products, or a choice of products ("any Archipelago jar candle").
 * The shopper picks a variant of each item — one per unit when an item is
 * ×2 or more — from the variants the merchant offers, with shared options
 * (Size) picked once for every item. The price is the picks'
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
          id: bundleComponents.id,
          componentProductId: bundleComponents.componentProductId,
          choiceProductIds: bundleComponents.choiceProductIds,
          label: bundleComponents.label,
          choiceLabel: bundleComponents.choiceLabel,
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
        slotId: r.id,
        componentProductId: r.componentProductId,
        productIds: productsOf(r),
        quantity: Number(r.quantity) || 1,
        allowedVariantIds: r.allowedVariantIds?.length
          ? r.allowedVariantIds
          : null,
        label: r.label?.trim() || null,
        choiceLabel: r.choiceLabel?.trim() || null,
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
          choiceProductIds: bundleComponents.choiceProductIds,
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
      new Set([...componentsByBundle.values()].flat().flatMap(productsOf)),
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
        // Every variant of every product the item offers.
        const options = productsOf(c)
          .flatMap((id) => variantsByProduct.get(id) ?? [])
          .filter(offeredBy(c.allowedVariantIds));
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
        stock: ONLINE_SELLABLE,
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

  /** This shop's bundle: another shop in the account can have the same slug. */
  async getBundleDetailBySlug(
    companyId: string,
    storeId: string,
    slug: string,
  ) {
    const bundle = await this.db.query.products.findFirst({
      where: and(
        eq(products.companyId, companyId),
        eq(products.storeId, storeId),
        eq(products.slug, slug),
      ),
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
   *
   * Each component's `componentProductId` is the item's own id (its
   * bundle_components row), so the same product can be two items. A choice
   * item ("any Archipelago jar candle") reads like one product whose first
   * option is the choice ("Scent: Jasmine, Positano…"), so clients show it
   * with the same option buttons as a colour.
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

    const componentProductIds = Array.from(
      new Set(rules.components.flatMap((r) => r.productIds)),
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

    /** A product's offered variants and its options narrowed to them. */
    const offeredOf = (
      product: any,
      offered: (v: { id: string }) => boolean,
    ) => {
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
        const norm = normaliseOptionName(attr.name);
        if (rules.sharedOptions.includes(norm) && !sharedNames.has(norm)) {
          sharedNames.set(norm, attr.name);
        }
        return {
          ...attr,
          options: attr.options.filter(keep),
          optionSwatches: attr.optionSwatches.filter((o) => keep(o.value)),
          optionImages: attr.optionImages.filter((o) => keep(o.value)),
        };
      });
      return { activeVariants, attributes };
    };

    let minTotal = 0;
    let maxTotal = 0;

    const components = rules.components
      .map((row) => {
        const slotProducts = row.productIds
          .map((id) => productById.get(id))
          .filter((p): p is NonNullable<typeof p> => !!p);
        if (!slotProducts.length) return null;
        const offered = offeredBy(row.allowedVariantIds);
        const first = slotProducts[0];
        const img = first.defaultImage;

        let attributes: any[];
        let variations: any[];
        let prices: number[];
        let name: string;

        if (slotProducts.length === 1) {
          const { activeVariants, attributes: attrs } = offeredOf(
            first,
            offered,
          );
          attributes = attrs;
          variations = activeVariants.map((v: any) =>
            mapVariantToWooLike(v, first),
          );
          prices = activeVariants.map((v: any) => effectivePriceOf(v));
          name = row.label ?? first.name;
        } else {
          // A choice: the products become the values of one more option,
          // first in line, and their own options are merged by name.
          const names = choiceNames(slotProducts.map((p) => p.name));
          const choiceName = row.choiceLabel ?? 'Choose';
          const merged = new Map<string, any>();
          variations = [];
          prices = [];
          slotProducts.forEach((product, i) => {
            const value = names.short[i];
            const { activeVariants, attributes: attrs } = offeredOf(
              product,
              offered,
            );
            const canonical = new Map<string, string>();
            for (const attr of attrs) {
              const key = normaliseOptionName(attr.name);
              const into = merged.get(key);
              if (!into) {
                merged.set(key, {
                  ...attr,
                  options: [...attr.options],
                  optionSwatches: [...attr.optionSwatches],
                  optionImages: [...attr.optionImages],
                });
              } else {
                for (const o of attr.options) {
                  if (
                    !into.options.some(
                      (x: string) => x.toLowerCase() === o.toLowerCase(),
                    )
                  ) {
                    into.options.push(o);
                  }
                }
                into.optionSwatches.push(...attr.optionSwatches);
                into.optionImages.push(...attr.optionImages);
              }
              canonical.set(attr.name, merged.get(key).name);
            }
            for (const v of activeVariants) {
              const mapped: any = mapVariantToWooLike(v, product);
              mapped.attributes = [
                { id: 0, name: choiceName, option: value },
                ...(mapped.attributes ?? []).map((a: any) => ({
                  ...a,
                  name: canonical.get(a.name) ?? a.name,
                })),
              ];
              variations.push(mapped);
              prices.push(effectivePriceOf(v));
            }
          });
          const choiceAttr = {
            id: 0,
            name: choiceName,
            slug: choiceName,
            position: 0,
            visible: true,
            variation: true,
            options: slotProducts
              .map((p, i) => ({ p, value: names.short[i] }))
              .filter(({ p }) =>
                variations.some((v: any) =>
                  v.attributes.some(
                    (a: any) =>
                      a.name === choiceName &&
                      a.option === names.short[slotProducts.indexOf(p)],
                  ),
                ),
              )
              .map(({ value }) => value),
            optionSwatches: [] as { value: string; hex: string }[],
            // Picking a candle shows that candle's photo.
            optionImages: slotProducts
              .map((p, i) => ({
                value: names.short[i],
                images: p.defaultImage?.url
                  ? [
                      {
                        id: p.defaultImage.id,
                        src: p.defaultImage.url,
                        alt: p.defaultImage.altText ?? null,
                      },
                    ]
                  : [],
              }))
              .filter((o) => o.images.length),
          };
          attributes = [
            choiceAttr,
            ...[...merged.values()].map((a, idx) => ({
              ...a,
              position: idx + 1,
            })),
          ];
          name = row.label ?? names.label;
        }

        const minPrice = prices.length ? Math.min(...prices) : 0;
        const maxPrice = prices.length ? Math.max(...prices) : 0;
        minTotal += minPrice * row.quantity;
        maxTotal += maxPrice * row.quantity;

        return {
          componentProductId: row.slotId,
          name,
          slug: first.slug,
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
   * exactly its quantity, each pick an active variant of a product that
   * item offers (its own, or one of its choices) and that the bundle
   * allows, and shared options (Size) the same on every item. A pick names
   * its item by the item's id; an older pick that names a product is
   * matched to the one item with that product. Returns one pick per item
   * and variant.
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

    const slotKeyOf = (key: string) => {
      if (rules.components.some((c) => c.slotId === key)) return key;
      const holders = rules.components.filter((c) =>
        c.productIds.includes(key),
      );
      if (holders.length > 1) {
        throw new BadRequestException('Pick each item in this bundle again');
      }
      return holders[0]?.slotId ?? key;
    };
    const keyed = (selections ?? []).map((sel) => ({
      ...sel,
      componentProductId: slotKeyOf(
        String(sel?.slotId ?? sel?.componentProductId ?? ''),
      ),
    }));
    const normalised = normaliseBundleSelections(
      rules.components.map((c) => ({
        componentProductId: c.slotId,
        quantity: c.quantity,
      })),
      keyed,
    );

    const variantIds = Array.from(new Set(normalised.map((s) => s.variantId)));
    const variants = await this.db.query.productVariants.findMany({
      where: (f, { and: qAnd, eq: qEq, inArray: qInArray }) =>
        qAnd(qEq(f.companyId, companyId), qInArray(f.id, variantIds)),
    });
    const variantById = new Map(variants.map((v) => [v.id, v]));
    const ruleBySlot = new Map(rules.components.map((c) => [c.slotId, c]));

    const picks: BundlePick[] = normalised.map((sel) => {
      const rule = ruleBySlot.get(sel.componentProductId)!;
      const variant = variantById.get(sel.variantId);
      if (!variant || !rule.productIds.includes(variant.productId)) {
        throw new BadRequestException(
          'A selected variant does not belong to its stated component product',
        );
      }
      if (variant.isActive === false || (variant as any).deletedAt) {
        throw new BadRequestException(
          'One of the options picked is no longer sold',
        );
      }
      if (!offeredBy(rule.allowedVariantIds)({ id: String(variant.id) })) {
        throw new BadRequestException(
          'One of the options picked is not offered in this bundle',
        );
      }
      return {
        slotId: rule.slotId,
        productId: variant.productId,
        variantId: sel.variantId,
        quantity: sel.quantity,
      };
    });

    if (rules.sharedOptions.length) {
      await this.assertSharedOptions(rules.sharedOptions, picks, variantById);
    }

    return { rules, selections: picks, variantById };
  }

  /** Every item with a shared option (Size) must be picked with the same value. */
  private async assertSharedOptions(
    shared: string[],
    picks: BundlePick[],
    variantById: Map<string, any>,
  ) {
    const productIds = Array.from(new Set(picks.map((p) => p.productId)));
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
        const opts = (optionsByProduct.get(pick.productId) ?? [])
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
   * packing can say what's inside without a live lookup: the item picked
   * (for a choice, the product the shopper chose), the variant's title,
   * options and SKU, and units per bundle. Also the bundle's unit cost
   * when every pick has a cost price.
   */
  async describePicks(companyId: string, picks: BundlePick[]) {
    const variantIds = Array.from(new Set(picks.map((p) => p.variantId)));
    const productIds = Array.from(new Set(picks.map((p) => p.productId)));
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
      const item: any = itemById.get(sel.productId);
      const opts = optionRows
        .filter((o) => o.productId === sel.productId)
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
      const attributes: Record<string, string> = {};
      ['option1', 'option2', 'option3'].forEach((key, idx) => {
        if (variant?.[key]) {
          attributes[opts[idx]?.name ?? `Option ${idx + 1}`] = variant[key];
        }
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
        slotId: sel.slotId,
        componentProductId: sel.productId,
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

    return {
      selections,
      unitCost: unitCost != null ? round2(unitCost) : null,
    };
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
   * checked picks.
   */
  /**
   * The picked items for `bundleQty` bundles are sellable at `locationId`,
   * or at the locations given between them (an online order gathers its
   * lines where it ships from, online-stock.ts).
   */
  async assertSelectionAvailable(
    companyId: string,
    locationId: string | string[],
    bundleProductId: string,
    selections: BundleComponentSelection[],
    bundleQty: number,
  ): Promise<BundlePick[]> {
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

    const locationIds = Array.isArray(locationId) ? locationId : [locationId];
    const stockRows = locationIds.length
      ? await this.db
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
              inArray(inventoryItems.locationId, locationIds),
              inArray(inventoryItems.productVariantId, [...required.keys()]),
            ),
          )
          .execute()
      : [];
    // Added up across the locations; one location's oversold count
    // doesn't eat another's stock.
    const sellableByVariant = new Map<string, number>();
    for (const r of stockRows) {
      const here =
        Number(r.available ?? 0) -
        Number(r.reserved ?? 0) -
        Number(r.safetyStock ?? 0);
      sellableByVariant.set(
        r.variantId,
        (sellableByVariant.get(r.variantId) ?? 0) +
          (locationIds.length > 1 ? Math.max(0, here) : here),
      );
    }

    for (const [variantId, need] of required) {
      const sellable = sellableByVariant.get(variantId) ?? 0;
      if (sellable < need) {
        throw new BadRequestException(
          'Insufficient stock for one or more bundle selections',
        );
      }
    }

    return picks;
  }
}
