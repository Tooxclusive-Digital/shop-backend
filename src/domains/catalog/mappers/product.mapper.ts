// src/modules/catalog/mappers/product.mapper.ts

import {
  products,
  productImages,
  productOptions,
  productOptionValues,
  productCategories,
  categories,
  productVariants,
} from 'src/infrastructure/drizzle/schema';
import { getEffectivePrice } from '../utils/pricing';
import { StorefrontProduct } from '../input/products/storefront-product.type';
import { isVideoMime } from '../utils/product-media';

// ---- DB row types ----
type ProductRow = typeof products.$inferSelect;
type ProductImageRow = typeof productImages.$inferSelect;
type ProductOptionRow = typeof productOptions.$inferSelect;
type ProductOptionValueRow = typeof productOptionValues.$inferSelect;
type ProductCategoryRow = typeof productCategories.$inferSelect;
type CategoryRow = typeof categories.$inferSelect;
type VariantRow = typeof productVariants.$inferSelect;

// ---- Input type with relations for single product ----
// ✅ variants include `image` now (variant.imageId -> productImages.id)
// ✅ product includes `defaultImage` now (products.defaultImageId -> productImages.id)
export type ProductWithRelations = ProductRow & {
  variants?: (VariantRow & { image?: ProductImageRow | null })[];
  images?: ProductImageRow[];
  defaultImage?: ProductImageRow | null;

  options?: (ProductOptionRow & {
    values?: (ProductOptionValueRow & {
      // Populated by the product query's `with`; absent everywhere the
      // caller did not ask for it, which is most callers.
      images?: {
        position: number | null;
        imageId: string;
        image?: ProductImageRow | null;
      }[];
    })[];
  })[];

  productCategories?: (ProductCategoryRow & {
    category?: CategoryRow | null;
  })[];

  defaultVariant?: VariantRow | null;

  bundleComponents?: {
    productId: string;
    name: string;
    slug: string;
    quantity: number;
    image: { id: string; src: string; alt: string | null } | null;
  }[];
};

// ---- Woo-like detail response (matches your frontend log; excludes meta_data) ----
export type ProductDetailResponse = {
  id: string;
  name: string;
  slug: string;
  permalink: string;

  type: 'simple' | 'variable' | string;

  price: string;
  regular_price: string;
  sale_price: string;
  on_sale: boolean;
  moq: number;

  average_rating: string;
  rating_count: number;
  /** "Bought by 120+ customers": a rounded count, or null (Bought by plugin). */
  bought_by: number | null;

  images: { id: string; src: string; alt: string | null }[];
  /**
   * The product's video, if it has one. Kept out of `images` so every
   * card, cart line and feed that takes images[0] still gets a photo;
   * galleries show it after the last photo.
   */
  video: { id: string; src: string; mimeType: string } | null;
  tags: { id: string; name: string; slug: string }[];

  categories: {
    id: string;
    name: string;
    slug: string;
    parentId: string | null;
    isHub?: boolean;
  }[];

  attributes: {
    id: number;
    name: string;
    slug: string;
    position: number;
    visible: boolean;
    variation: boolean;
    options: string[];
    /** Merchant palette hex per value; absent for non-colour options. */
    optionSwatches?: { value: string; hex: string | null }[];
    /**
     * The gallery for each value that has one — "Navy" -> its five
     * shots. Absent when nothing is tagged, which is the default.
     */
    optionImages?: {
      value: string;
      images: { id: string; src: string; alt: string | null }[];
    }[];
  }[];

  /**
   * Grouped specifications. Empty for products with none, so a page
   * renders its spec blocks only when there is data behind them.
   */
  specs: {
    group: string | null;
    items: {
      key: string;
      label: string;
      value: string;
      unit: string | null;
    }[];
  }[];

  /** The measurements drawn out, shown with the Dimensions specs. */
  dimensions_image: { src: string; alt: string } | null;

  description: string;
  short_description: string;

  variations: {
    id: string;

    price: string;
    regular_price: string;
    sale_price: string;
    on_sale: boolean;

    manage_stock: boolean;
    stock_quantity: number | null;
    stock_status: 'instock' | 'outofstock' | 'onbackorder';

    weight: string;

    image: { id: string; src: string; alt: string | null } | null;

    attributes: { id: number; name: string; option: string }[];

    // ✅ Woo-like meta_data array
    meta_data: { key: string; value: any }[];
  }[];

  manage_stock: boolean;
  stock_quantity: number | null;
  weight: string;
  stock_status: 'instock' | 'outofstock' | 'onbackorder';

  // ✅ present only for productType === 'bundle' — the components that
  // make up this bundle, so the storefront can show what's included.
  bundle_components?: {
    product_id: string;
    name: string;
    slug: string;
    quantity: number;
    image: { id: string; src: string; alt: string | null } | null;
  }[];

  price_html: string;

  // ✅ Woo-like meta_data array (product level)
  meta_data: { key: string; value: any }[];
};

// ---- List row used by listProducts() ----
type ProductListRowStoreFront = {
  id: string;
  name: string;
  slug: string;
  description?: string | null;

  minPrice: number | null;
  maxPrice: number | null;

  imageUrl: string | null;
  /** Second gallery photo — the storefront card crossfades to this on
   * hover, when present. */
  secondImageUrl?: string | null;
  categories: {
    id: string;
    name: string;
    slug: string;
    parentId: string | null;
  }[];

  averageRating: number | null;
  ratingCount: number | null;

  priceLabel: string;
  onSale: boolean;
  salePrice: number | null;
  saleLabel: string | null;
  minSalePrice: number | null;
  maxSalePrice: number | null;

  /** Total sellable units across active variants. */
  stock?: number;

  attributes?: ReturnType<typeof mapProductAttributes>;
  /** Grouped specifications; empty for products with none. */
  specs?: ReturnType<typeof mapProductSpecs>;
  variations?: ReturnType<typeof mapVariantToWooLike>[];
};

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

function buildPermalink(slug: string): string {
  return `/products/${slug}`;
}

// Intl.NumberFormat with no/default locale silently prints the raw ISO
// code instead of a symbol for currencies the locale doesn't recognize
// (e.g. "NGN 90.00" instead of "₦90.00") — pin a home locale per currency
// so the symbol always resolves correctly. Mirrors the frontend's
// CURRENCY_LOCALES map (client/src/shared/utils/format-money.ts) so
// price_html matches whatever the storefront's own formatter would show.
const CURRENCY_LOCALES: Record<string, string> = {
  NGN: 'en-NG',
  GHS: 'en-GH',
  KES: 'en-KE',
  ZAR: 'en-ZA',
  GBP: 'en-GB',
  USD: 'en-US',
  EUR: 'en-IE',
  CAD: 'en-CA',
  AUD: 'en-AU',
};

function formatMoney(amount: number, currency: string) {
  return new Intl.NumberFormat(CURRENCY_LOCALES[currency], {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

export function buildPriceHtmlRange(
  min: number,
  max: number,
  currency: string,
) {
  if (!Number.isFinite(min)) min = 0;
  if (!Number.isFinite(max)) max = 0;

  const minF = formatMoney(min, currency);
  const maxF = formatMoney(max, currency);

  if (min === max) return minF;
  return `${minF} – ${maxF}`;
}

export function buildDiscountAwarePriceHtml(
  minRegular: number,
  maxRegular: number,
  minSale: number | null,
  onSale: boolean,
  currency: string,
) {
  if (!minRegular) return '';
  // not on sale -> keep your existing range html
  if (!onSale || !minSale || minSale <= 0 || minSale >= minRegular) {
    return buildPriceHtmlRange(minRegular, maxRegular || minRegular, currency);
  }

  // on sale -> show regular (range) crossed out, and sale shown
  const regularHtml = buildPriceHtmlRange(
    minRegular,
    maxRegular || minRegular,
    currency,
  );
  const saleHtml = buildPriceHtmlRange(minSale, minSale, currency);

  return `<del>${regularHtml}</del> <ins>${saleHtml}</ins>`;
}

function getVariantEffectivePrice(v: VariantRow): number {
  const effective = getEffectivePrice({
    regularPrice: v.regularPrice,
    salePrice: v.salePrice,
    saleStartAt: v.saleStartAt ?? null,
    saleEndAt: v.saleEndAt ?? null,
  });

  return Number(effective ?? 0);
}

function getVariantRegularPrice(v: VariantRow): number {
  return Number(v.regularPrice ?? 0);
}

function getVariantSalePrice(v: VariantRow): number | null {
  return v.salePrice != null ? Number(v.salePrice) : null;
}

/**
 * Specs as the storefront consumes them: grouped, ordered, and carrying
 * the label the shopper reads.
 *
 * Grouping happens here rather than on the client because the group is
 * what decides layout — a "dimensions" group renders a size table, a
 * "layers" group an ordered list — and every consumer would otherwise
 * reimplement the same reduce.
 */
export function mapProductSpecs(product: ProductWithRelations) {
  const rows = ((product as any).specs ?? []) as Array<{
    group: string | null;
    key: string;
    label: string;
    value: string;
    unit: string | null;
    position: number;
  }>;

  if (!rows.length) return [];

  const byGroup = new Map<string, typeof rows>();
  for (const row of rows) {
    // Null group is a real bucket, not missing data — those render in a
    // generic table rather than being dropped.
    const group = row.group ?? '';
    const list = byGroup.get(group) ?? [];
    list.push(row);
    byGroup.set(group, list);
  }

  return [...byGroup.entries()].map(([group, items]) => ({
    group: group || null,
    items: items
      .slice()
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
      .map((i) => ({
        key: i.key,
        label: i.label,
        value: i.value,
        unit: i.unit,
      })),
  }));
}

export function mapProductAttributes(product: ProductWithRelations) {
  const opts = (product.options ?? [])
    .slice()
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));

  return opts.map((opt, idx) => ({
    id: 0, // Woo often uses 0 for custom attributes
    name: opt.name,
    slug: opt.name, // keep "Size" / "Color" casing like your Woo example
    position: idx,
    visible: true,
    variation: true,
    // `options` stays a string[] — the storefront and the mobile app
    // both read it, and Woo compatibility is the whole point of this
    // shape. The merchant's palette hex rides alongside in a new
    // optional field instead, so nothing that consumes `options` today
    // has to change.
    options: (opt.values ?? []).map((v) => v.value),
    optionSwatches: (opt.values ?? [])
      .map((v) => ({
        value: v.value,
        hex: (v as any).color?.hex ?? null,
      }))
      .filter((o) => o.hex),
    // The gallery to show when this value is selected — the five Navy
    // shots. Keyed by value string like optionSwatches above, not by
    // option-value id: the storefront only ever sees `options` as
    // strings, so ids would be unmatchable there.
    //
    // Omitted entirely when a merchant has tagged nothing, which is
    // every product but the ones deliberately set up this way. The
    // storefront falls back to the product's own gallery, exactly as
    // before.
    optionImages: (opt.values ?? [])
      .map((v) => ({
        value: v.value,
        images: ((v as any).images ?? [])
          .slice()
          .sort((a: any, b: any) => (a.position ?? 0) - (b.position ?? 0))
          .map((row: any) => ({
            id: row.image?.id ?? row.imageId,
            src: row.image?.url ?? '',
            alt: row.image?.altText ?? null,
          }))
          .filter((img: { src: string }) => !!img.src),
      }))
      .filter((o) => o.images.length),
  }));
}

/**
 * Convert your DB metadata object into Woo-like meta_data array
 * (and keep value as-is).
 */
function recordToMetaData(record: unknown): { key: string; value: any }[] {
  if (!record || typeof record !== 'object') return [];
  return Object.entries(record as Record<string, any>).map(([key, value]) => ({
    key,
    value,
  }));
}

function buildProductMetaData(product: ProductWithRelations) {
  // Your DB has seoTitle/seoDescription/metadata
  const seoTitle = (product as any).seoTitle ?? null;
  const seoDescription = (product as any).seoDescription ?? null;
  const metadataObj = (product as any).metadata ?? {};

  return [
    { key: 'seo_title', value: seoTitle },
    { key: 'seo_description', value: seoDescription },
    ...recordToMetaData(metadataObj),
  ];
}

function buildVariantMetaData(variant: VariantRow) {
  // Your DB has variant.metadata
  const metadataObj = (variant as any).metadata ?? {};
  return recordToMetaData(metadataObj);
}

// 2) Mapper: include stock in variation payload (mapVariantToWooLike)
export function mapVariantToWooLike(
  variant: VariantRow & { image?: ProductImageRow | null; stock?: number },
  product: ProductWithRelations,
) {
  const effective = getVariantEffectivePrice(variant);
  const regular = getVariantRegularPrice(variant);
  const sale = getVariantSalePrice(variant);

  const opts = (product.options ?? [])
    .slice()
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));

  const attributes: { id: number; name: string; option: string }[] = [];

  if (variant.option1) {
    attributes.push({
      id: 0,
      name: opts[0]?.name ?? 'Option 1',
      option: variant.option1,
    });
  }
  if (variant.option2) {
    attributes.push({
      id: 0,
      name: opts[1]?.name ?? 'Option 2',
      option: variant.option2,
    });
  }
  if (variant.option3) {
    attributes.push({
      id: 0,
      name: opts[2]?.name ?? 'Option 3',
      option: variant.option3,
    });
  }

  const img = variant.image ?? null;
  const image = img
    ? { id: img.id, src: img.url ?? '', alt: img.altText ?? null }
    : null;

  const stock_quantity = Number(variant.stock ?? 0);

  // ✅ Woo-like: if you want FE to enforce qty, set manage_stock true + stock_quantity
  const manage_stock = true;

  // ✅ stock status based on quantity (not price)
  const stock_status: 'instock' | 'outofstock' | 'onbackorder' =
    stock_quantity > 0 ? 'instock' : 'outofstock';

  return {
    id: variant.id,

    price: String(effective),
    regular_price: String(regular),
    sale_price: sale != null ? String(sale) : '',
    on_sale: sale != null && sale < regular,

    manage_stock,
    stock_quantity,
    stock_status,

    weight: variant.weight != null ? String(variant.weight) : '',

    image,
    attributes,

    meta_data: buildVariantMetaData(variant),
  };
}

// -----------------------------------------------------------------------------
// ✅ Single product mapper (storefront detail)
// -----------------------------------------------------------------------------

export function mapProductToDetailResponse(
  product: ProductWithRelations,
  currency: string = 'NGN',
): ProductDetailResponse {
  // The detail queries load every gallery row, including ones a save
  // soft-deleted, so those are dropped here.
  const live = (product.images ?? []).filter((img) => !img.deletedAt);
  const photos = live.filter((img) => !isVideoMime(img.mimeType));
  const videoRow = live.find((img) => isVideoMime(img.mimeType));
  const video = videoRow
    ? {
        id: videoRow.id,
        src: videoRow.url ?? '',
        mimeType: videoRow.mimeType!,
      }
    : null;

  const hero =
    (product.defaultImage && !isVideoMime(product.defaultImage.mimeType)
      ? product.defaultImage
      : null) ?? (photos.length ? photos[0] : null);

  // images (hero first, then rest, dedup, position sort)
  const all = photos.slice().sort((a, b) => {
    const ap = a.position ?? 0;
    const bp = b.position ?? 0;
    return ap - bp;
  });

  const ordered = hero
    ? [hero, ...all.filter((img) => img.id !== hero.id)]
    : all;

  const images = Array.from(
    new Map(ordered.map((i) => [i.id, i])).values(),
  ).map((img: any) => ({
    id: img.id,
    src: img.url ?? '',
    alt: img.altText ?? null,
  }));

  // ✅ bundles have no images of their own beyond a borrowed hero image —
  // fold in every component's image so the gallery shows what's included.
  const bundleComponents = product.bundleComponents ?? [];
  if (bundleComponents.length) {
    const seen = new Set(images.map((i) => i.id));
    for (const c of bundleComponents) {
      if (c.image && !seen.has(c.image.id)) {
        seen.add(c.image.id);
        images.push(c.image);
      }
    }
  }

  // categories (dedup + infer hub + parent->child order)
  const rawCats = (product.productCategories ?? [])
    .map((pc) => pc.category)
    .filter(Boolean) as Array<{
    id: string;
    name: string;
    slug: string;
    parentId: string | null;
    isHub?: boolean | null;
  }>;

  const byId = new Map(rawCats.map((c) => [c.id, c]));
  const uniqueCats = Array.from(byId.values());

  const hasAnyChild = new Set<string>();
  for (const c of uniqueCats) {
    if (c.parentId) hasAnyChild.add(c.parentId);
  }

  const catsWithHub = uniqueCats.map((c) => ({
    ...c,
    isHub: typeof c.isHub === 'boolean' ? c.isHub : hasAnyChild.has(c.id),
  }));

  let orderedCats = catsWithHub;
  const childWithParent = catsWithHub.find(
    (c) => c.parentId && byId.has(c.parentId),
  );

  if (childWithParent?.parentId) {
    const parent = byId.get(childWithParent.parentId)!;
    const child = childWithParent;

    const parentWithHub = catsWithHub.find((c) => c.id === parent.id) ?? parent;
    const childWithHub = catsWithHub.find((c) => c.id === child.id) ?? child;

    orderedCats = [
      { ...parentWithHub, isHub: Boolean(parentWithHub.isHub) },
      { ...childWithHub, isHub: Boolean(childWithHub.isHub) },
      ...catsWithHub.filter((c) => c.id !== parent.id && c.id !== child.id),
    ];
  }

  const categories = orderedCats.map((c) => ({
    id: c.id,
    name: c.name,
    slug: c.slug,
    parentId: c.parentId ?? null,
    isHub: Boolean(c.isHub),
  }));

  const attributes = mapProductAttributes(product);
  const specs = mapProductSpecs(product);
  const activeVariants = (product.variants ?? []).filter((v) => v.isActive);

  const isVariable =
    attributes.some((a) => a.variation) && activeVariants.length > 0;

  // pricing helpers
  const getVariantRegular = (v: any) => Number(v.regularPrice ?? v.price ?? 0);
  const getVariantSale = (v: any) => Number(v.salePrice ?? 0);

  const isVariantOnSale = (v: any) => {
    const r = getVariantRegular(v);
    const s = getVariantSale(v);
    return s > 0 && r > 0 && s < r;
  };

  const getVariantEffective = (v: any) => {
    const r = getVariantRegular(v);
    const s = getVariantSale(v);
    return isVariantOnSale(v) ? s : r;
  };

  const pricingBase = activeVariants.length ? activeVariants : [];

  const effectivePrices = pricingBase
    .map(getVariantEffective)
    .filter((n) => n > 0);
  const regularPrices = pricingBase.map(getVariantRegular).filter((n) => n > 0);
  const salePrices = pricingBase
    .filter(isVariantOnSale)
    .map(getVariantSale)
    .filter((n) => n > 0);

  const minEffective = effectivePrices.length
    ? Math.min(...effectivePrices)
    : 0;
  const maxEffective = effectivePrices.length
    ? Math.max(...effectivePrices)
    : 0;

  const minRegular = regularPrices.length ? Math.min(...regularPrices) : 0;
  const minSale = salePrices.length ? Math.min(...salePrices) : 0;

  const onSale = pricingBase.some(isVariantOnSale);

  const primaryVariant = activeVariants[0] ?? null;

  const simpleRegular = primaryVariant
    ? getVariantRegular(primaryVariant)
    : minRegular;
  const simpleSale =
    primaryVariant && isVariantOnSale(primaryVariant)
      ? getVariantSale(primaryVariant)
      : 0;
  const simpleOnSale = primaryVariant
    ? isVariantOnSale(primaryVariant)
    : onSale;

  // ✅ variations must include stock_quantity via mapVariantToWooLike
  const variations = activeVariants.map((v) =>
    mapVariantToWooLike(v as any, product),
  );

  // ✅ stock: product-level
  // variable => sum of variant stock
  // simple => primary variant stock
  const totalStock = activeVariants.reduce(
    (sum, v: any) => sum + Number(v.stock ?? 0),
    0,
  );

  const simpleStock = Number((primaryVariant as any)?.stock ?? 0);
  const productStockQty = isVariable ? totalStock : simpleStock;

  return {
    id: product.id,
    name: product.name,
    slug: product.slug,
    permalink: buildPermalink(product.slug),
    moq: (product as any).moq ?? 1,
    type:
      product.productType === 'bundle'
        ? 'bundle'
        : isVariable
          ? 'variable'
          : 'simple',

    price: String(
      isVariable ? minEffective : simpleOnSale ? simpleSale : simpleRegular,
    ),
    regular_price: String(isVariable ? minRegular : simpleRegular),
    sale_price: isVariable
      ? minSale > 0
        ? String(minSale)
        : ''
      : simpleSale > 0
        ? String(simpleSale)
        : '',
    on_sale: Boolean(isVariable ? onSale : simpleOnSale),

    average_rating: Number((product as any).average_rating ?? 0).toFixed(2),
    rating_count: Number((product as any).rating_count ?? 0),
    bought_by: (product as any).bought_by ?? null,

    images,
    video,
    tags: [],

    categories,
    attributes,
    specs,
    // The product's measurements drawn out, shown with its Dimensions
    // specs. Null when it has none, which is most products.
    dimensions_image: product.dimensionsImageUrl
      ? {
          src: product.dimensionsImageUrl ?? '',
          alt: `${product.name} dimensions`,
        }
      : null,

    description: product.description ?? '',
    short_description: '',

    variations,

    // ✅ stock fields FE can enforce
    manage_stock: true,
    stock_quantity: productStockQty,
    stock_status: productStockQty > 0 ? 'instock' : 'outofstock',

    weight: '',

    ...(bundleComponents.length
      ? {
          bundle_components: bundleComponents.map((c) => ({
            product_id: c.productId,
            name: c.name,
            slug: c.slug,
            quantity: c.quantity,
            image: c.image,
          })),
        }
      : {}),

    price_html: buildPriceHtmlRange(minEffective, maxEffective, currency),

    meta_data: buildProductMetaData(product),
  };
}

// -----------------------------------------------------------------------------
// ✅ List mapper (storefront cards)
// -----------------------------------------------------------------------------

export function mapProductsListToStorefront(
  rows: ProductListRowStoreFront[],
  currency: string = 'NGN',
): StorefrontProduct[] {
  return rows.map((p) => {
    const regularMin = p.minPrice ?? 0;
    const regularMax = p.maxPrice ?? p.minPrice ?? 0;

    const saleMin = p.minSalePrice ?? null;

    // ✅ compute onSale purely from values
    const onSale =
      saleMin != null && saleMin > 0 && regularMin > 0 && saleMin < regularMin;

    // price_html must be currency-formatted, same as every other listing
    // endpoint — the old local rangeLabel() here built raw "8500 - 35000"
    // strings with no currency symbol at all, discarding the correctly
    // formatted price_html already computed upstream in listProducts().
    const price_html = buildDiscountAwarePriceHtml(
      regularMin,
      regularMax,
      saleMin,
      onSale,
      currency,
    );

    const current = onSale ? saleMin! : regularMin;

    const stockQuantity = p.stock ?? 0;

    return {
      id: p.id,
      name: p.name,
      slug: p.slug,
      permalink: buildPermalink(p.slug),

      // Listing endpoints previously returned no description at all, so a
      // storefront that wanted a line of copy per row had nothing to show.
      // Kept as the raw stored value: it can be HTML, and it's the
      // consumer that decides how much of it to render.
      description: p.description ?? '',

      price: String(current),
      regular_price: String(regularMin),
      sale_price: onSale ? String(saleMin) : null,
      on_sale: onSale,

      price_html,

      average_rating: (p.averageRating ?? 0).toFixed(2),
      rating_count: p.ratingCount ?? 0,
      images: [
        ...(p.imageUrl ? [{ src: p.imageUrl ?? '', alt: p.name }] : []),
        ...(p.secondImageUrl
          ? [{ src: p.secondImageUrl ?? '', alt: p.name }]
          : []),
      ],
      tags: (p.categories ?? [])
        .slice(0, 1)
        .map((c) => ({ name: c.name, slug: c.id })),

      // Full list, unlike tags above — a rail building a filter-pill row
      // across several products needs every category each one belongs
      // to, not just the first.
      categories: p.categories ?? [],

      manage_stock: true,
      stock_quantity: stockQuantity,
      stock_status: stockQuantity > 0 ? 'instock' : 'outofstock',

      attributes: p.attributes ?? [],
      variations: p.variations ?? [],
    };
  });
}

// src/features/products/mappers/map-product-to-collection-list-response.ts

export function mapProductToCollectionListResponse(
  product: ProductWithRelations & {
    average_rating?: number;
    rating_count?: number;

    // pricing fields injected from query
    minRegular?: number | null;
    maxRegular?: number | null;
    minSale?: number | null;
    onSale?: boolean | number;

    // sellable stock injected from query
    stock?: number;
  },
  currency: string = 'NGN',
) {
  /* ================= HERO IMAGE ================= */
  // A card shows photos only — never the product's video.
  const photos = (product.images ?? []).filter(
    (img) => !isVideoMime(img.mimeType),
  );
  const hero = product.defaultImage ?? (photos.length ? photos[0] : null);

  // Second gallery photo — the storefront card crossfades to this on
  // hover. Position-ordered, excluding whichever image is the hero.
  const second = photos
    .filter((img) => img.id !== hero?.id)
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))[0];

  const images = [
    ...(hero
      ? [{ id: hero.id, src: hero.url ?? '', alt: hero.altText ?? null }]
      : []),
    ...(second
      ? [
          {
            id: second.id,
            src: second.url ?? '',
            alt: second.altText ?? null,
          },
        ]
      : []),
  ];

  /* ================= CATEGORIES ================= */
  const categories = (product.productCategories ?? [])
    .filter((pc) => pc.category)
    .map((pc) => ({
      id: pc.category!.id,
      name: pc.category!.name,
      slug: pc.category!.slug,
    }));

  /* ================= ATTRIBUTES ================= */
  const attributes = mapProductAttributes(product);
  const specs = mapProductSpecs(product);
  const isVariable = attributes.some((a) => a.variation);

  /* ================= VARIATIONS ================= */
  // Colour swatches + hover image-swap on the storefront card read this.
  const activeVariants = (product.variants ?? []).filter((v) => v.isActive);
  const variations = activeVariants.map((v) =>
    mapVariantToWooLike(v as any, product),
  );

  /* ================= PRICING ================= */
  const minRegular = Number(product.minRegular ?? 0);
  const maxRegular = Number(product.maxRegular ?? minRegular);
  const minSale = Number(product.minSale ?? 0);
  const onSale = Boolean(product.onSale);

  // effective display price
  const minEffective = onSale && minSale > 0 ? minSale : minRegular;
  const maxEffective = maxRegular || minEffective;

  const stockQuantity = product.stock ?? 0;

  /* ================= RESPONSE ================= */
  return {
    id: product.id,
    name: product.name,
    slug: product.slug,
    date_created: product.createdAt,
    permalink: buildPermalink(product.slug),

    type: isVariable ? 'variable' : 'simple',

    // Woo-like pricing fields (used by cards & details)
    price: String(minEffective),
    regular_price: String(minRegular),
    sale_price: onSale && minSale > 0 ? String(minSale) : '',
    on_sale: onSale,

    average_rating: Number(product.average_rating ?? 0).toFixed(2),
    rating_count: Number(product.rating_count ?? 0),

    images,
    tags: [],

    categories,
    attributes,
    specs,
    variations,

    price_html: buildPriceHtmlRange(minEffective, maxEffective, currency),

    manage_stock: true,
    stock_quantity: stockQuantity,
    stock_status: stockQuantity > 0 ? 'instock' : 'outofstock',
  };
}
