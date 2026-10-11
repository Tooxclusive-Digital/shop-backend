// src/modules/catalog/product-discovery.service.ts
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import {
  products,
  productImages,
  productVariants,
  productReviews,
  productCategories,
  categories,
  inventoryItems,
  productChannels,
} from 'src/infrastructure/drizzle/schema';
import { orders } from 'src/infrastructure/drizzle/schema'; // or wherever you export it
import { orderItems } from 'src/infrastructure/drizzle/schema'; // or wherever you export it
import { ProductListRowStoreFront } from '../input/product-list-row-storefront.type';
import { InventoryAvailabilityService } from 'src/domains/commerce/inventory/services/inventory-availability.service';

type DiscoveryOpts = {
  limit?: number;
  offset?: number;
  search?: string;
};

@Injectable()
export class ProductDiscoveryService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly inventoryAvailability: InventoryAvailabilityService,
  ) {}

  private async resolveOnlineLocationId(
    companyId: string,
    storeId: string,
  ): Promise<string | null> {
    try {
      return await this.inventoryAvailability.getWarehouseLocationId(
        companyId,
        storeId,
      );
    } catch {
      return null;
    }
  }

  // ---------------------------------------------------------------------------
  // LATEST
  // ---------------------------------------------------------------------------
  async listLatestStorefrontProducts(
    companyId: string,
    storeId: string,
    opts?: DiscoveryOpts,
  ): Promise<ProductListRowStoreFront[]> {
    const limit = opts?.limit ?? 12;
    const offset = opts?.offset ?? 0;
    const search = opts?.search?.trim() || null;

    const cacheKey = [
      'catalog',
      'discovery',
      'latest',
      'v4', // bump when the row shape changes (v4: description added)
      storeId,
      JSON.stringify({ limit, offset, search }),
    ];

    return this.cache.getOrSetVersioned(companyId, cacheKey, async () => {
      const where = [
        eq(products.companyId, companyId),
        eq(products.storeId, storeId),
        eq(products.status, 'active'),
        isNull(products.deletedAt),
        sql`EXISTS (
          SELECT 1 FROM ${productChannels} pc
          WHERE pc.product_id = ${products.id}
            AND pc.channel = 'storefront'
        )`,
      ] as any[];

      if (search) where.push(sql`${products.name} ILIKE ${`%${search}%`}`);

      const idRows = await this.db
        .select({ id: products.id })
        .from(products)
        .where(and(...where))
        .orderBy(sql`${products.createdAt} DESC`)
        .limit(limit)
        .offset(offset)
        .execute();

      return this.hydrateStorefrontRows(
        companyId,
        storeId,
        idRows.map((r) => r.id),
      );
    });
  }

  // ---------------------------------------------------------------------------
  // ON SALE
  // ---------------------------------------------------------------------------
  async listOnSaleStorefrontProducts(
    companyId: string,
    storeId: string,
    opts?: DiscoveryOpts,
  ): Promise<ProductListRowStoreFront[]> {
    const limit = opts?.limit ?? 12;
    const offset = opts?.offset ?? 0;
    const search = opts?.search?.trim() || null;

    const cacheKey = [
      'catalog',
      'discovery',
      'onSale',
      'v4', // bump when the row shape changes (v4: description added)
      storeId,
      JSON.stringify({ limit, offset, search }),
    ];

    return this.cache.getOrSetVersioned(companyId, cacheKey, async () => {
      const where = [
        eq(products.companyId, companyId),
        eq(products.storeId, storeId),
        eq(products.status, 'active'),
        isNull(products.deletedAt),
        sql`EXISTS (
          SELECT 1 FROM ${productChannels} pc
          WHERE pc.product_id = ${products.id}
            AND pc.channel = 'storefront'
        )`,

        // ✅ at least one active variant that is truly on sale
        sql`EXISTS (
          SELECT 1
          FROM ${productVariants} v
          WHERE v.company_id = ${companyId}
            AND v.product_id = ${products.id}
            AND v.deleted_at IS NULL
            AND v.is_active = true
            AND v.sale_price > 0
            AND v.regular_price > 0
            AND v.sale_price < v.regular_price
        )`,
      ] as any[];

      if (search) where.push(sql`${products.name} ILIKE ${`%${search}%`}`);

      const idRows = await this.db
        .select({ id: products.id })
        .from(products)
        .where(and(...where))
        .orderBy(sql`${products.createdAt} DESC`)
        .limit(limit)
        .offset(offset)
        .execute();

      return this.hydrateStorefrontRows(
        companyId,
        storeId,
        idRows.map((r) => r.id),
      );
    });
  }

  // ---------------------------------------------------------------------------
  // BEST SELLERS (paid orders only, last N days)
  // - counts units sold from order_items.quantity
  // - uses order_items.product_id when present
  // - falls back to variant->product lookup when product_id is null
  // ---------------------------------------------------------------------------
  /**
   * Slug(s) a merchant might use for a manually-curated "best seller"
   * category — checked in order, first match wins. Kept as a list rather
   * than one fixed string since merchants set this up themselves and
   * "best-seller" vs "bestsellers" is a real naming split we can't
   * control.
   */
  private static readonly BEST_SELLER_CATEGORY_SLUGS = [
    'best-seller',
    'best-sellers',
    'bestseller',
    'bestsellers',
  ];

  async listBestSellerStorefrontProducts(
    companyId: string,
    storeId: string,
    opts?: {
      limit?: number;
      offset?: number;
      windowDays?: number; // default 30
    },
  ): Promise<ProductListRowStoreFront[]> {
    const limit = opts?.limit ?? 12;
    const offset = opts?.offset ?? 0;
    const windowDays = opts?.windowDays ?? 30;

    const since = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);

    const cacheKey = [
      'catalog',
      'discovery',
      'bestSellers',
      'v5', // bump when the row shape changes (v5: category-slug fallback merged in)
      storeId,
      JSON.stringify({ limit, offset, windowDays }),
    ];

    return this.cache.getOrSetVersioned(companyId, cacheKey, async () => {
      /**
       * We use:
       * - orders.paidAt IS NOT NULL (strong signal of payment)
       * - orders.createdAt >= since
       * - order_items.companyId matches companyId
       *
       * And coalesce product id from:
       *   COALESCE(order_items.product_id, product_variants.product_id)
       */
      const productIdExpr = sql<string>`COALESCE(${orderItems.productId}, ${productVariants.productId})`;

      const rows = await this.db
        .select({
          productId: productIdExpr,
          units: sql<number>`SUM(${orderItems.quantity})`,
        })
        .from(orderItems)
        .innerJoin(
          orders,
          and(
            eq(orders.id, orderItems.orderId),
            eq(orders.companyId, companyId),
            eq(orders.storeId, storeId),
            sql`${orders.paidAt} IS NOT NULL`,
            sql`${orders.createdAt} >= ${since}`,
          ),
        )
        .leftJoin(
          productVariants,
          and(
            eq(productVariants.companyId, companyId),
            eq(productVariants.id, orderItems.variantId),
            isNull(productVariants.deletedAt),
          ),
        )
        .where(
          and(
            eq(orderItems.companyId, companyId),
            // ignore rows where we can't resolve a product id
            sql`${productIdExpr} IS NOT NULL`,
          ),
        )
        .groupBy(productIdExpr)
        .orderBy(sql`SUM(${orderItems.quantity}) DESC`)
        .limit(limit)
        .offset(offset)
        .execute();

      let productIds = rows.map((r) => r.productId).filter(Boolean) as string[];

      // Order-history results are the primary signal and keep their rank
      // order first. If that didn't fill the page (a new store with no
      // sales yet, or just fewer than `limit` distinct products sold in
      // the window), a merchant-curated "best seller" category — if one
      // exists — fills the remaining slots, deduped against what's
      // already there.
      if (productIds.length < limit) {
        const seen = new Set(productIds);
        const fromCategory = await this.listActiveProductIdsForCategorySlugs(
          companyId,
          storeId,
          ProductDiscoveryService.BEST_SELLER_CATEGORY_SLUGS,
          limit - productIds.length,
          seen,
        );
        productIds = [...productIds, ...fromCategory];
      }

      return this.hydrateStorefrontRows(companyId, storeId, productIds);
    });
  }

  /**
   * Product ids belonging to any of the given category slugs, in
   * category-position order, excluding anything already in `exclude` and
   * capped at `limit`. First matching slug wins — a store is not expected
   * to have both "best-seller" and "best-sellers" set up at once, but if
   * it somehow did, only one is used rather than merging both.
   */
  private async listActiveProductIdsForCategorySlugs(
    companyId: string,
    storeId: string,
    slugs: string[],
    limit: number,
    exclude: Set<string>,
  ): Promise<string[]> {
    if (limit <= 0) return [];

    const [category] = await this.db
      .select({ id: categories.id })
      .from(categories)
      .where(
        and(
          eq(categories.companyId, companyId),
          eq(categories.storeId, storeId),
          inArray(categories.slug, slugs),
          isNull(categories.deletedAt),
        ),
      )
      .limit(1)
      .execute();

    if (!category) return [];

    const rows = await this.db
      .select({ productId: productCategories.productId })
      .from(productCategories)
      .innerJoin(
        products,
        and(
          eq(products.id, productCategories.productId),
          eq(products.companyId, companyId),
          eq(products.storeId, storeId),
          eq(products.status, 'active'),
          isNull(products.deletedAt),
          sql`EXISTS (
            SELECT 1 FROM ${productChannels} pc
            WHERE pc.product_id = ${products.id}
              AND pc.channel = 'storefront'
          )`,
        ),
      )
      .where(
        and(
          eq(productCategories.companyId, companyId),
          eq(productCategories.categoryId, category.id),
        ),
      )
      .orderBy(productCategories.position)
      .execute();

    const out: string[] = [];
    for (const r of rows) {
      if (exclude.has(r.productId) || out.includes(r.productId)) continue;
      out.push(r.productId);
      if (out.length >= limit) break;
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // HYDRATION (returns ProductListRowStoreFront in the SAME ORDER as productIds)
  // ---------------------------------------------------------------------------
  private async hydrateStorefrontRows(
    companyId: string,
    storeId: string,
    productIds: string[],
  ): Promise<ProductListRowStoreFront[]> {
    if (!productIds.length) return [];

    // 1) Base product info + default image
    const baseRows = await this.db
      .select({
        id: products.id,
        name: products.name,
        slug: products.slug,
        description: products.description,
        imageUrl: productImages.url,
      })
      .from(products)
      .leftJoin(
        productImages,
        and(
          eq(productImages.companyId, products.companyId),
          eq(productImages.id, products.defaultImageId),
          isNull(productImages.deletedAt),
        ),
      )
      .where(
        and(
          eq(products.companyId, companyId),
          eq(products.storeId, storeId),
          inArray(products.id, productIds),
          eq(products.status, 'active'),
          isNull(products.deletedAt),
          sql`EXISTS (
            SELECT 1 FROM ${productChannels} pc
            WHERE pc.product_id = ${products.id}
              AND pc.channel = 'storefront'
          )`,
        ),
      )
      .execute();

    const baseById = new Map(baseRows.map((r) => [r.id, r]));

    // 2) Price aggregates (regular min/max + sale min/max)
    const priceRows = await this.db
      .select({
        productId: productVariants.productId,

        minPrice: sql<
          string | null
        >`MIN(NULLIF(${productVariants.regularPrice}, 0))`,
        maxPrice: sql<
          string | null
        >`MAX(NULLIF(${productVariants.regularPrice}, 0))`,

        minSalePrice: sql<string | null>`
          MIN(
            CASE
              WHEN NULLIF(${productVariants.salePrice}, 0) IS NOT NULL
               AND NULLIF(${productVariants.regularPrice}, 0) IS NOT NULL
               AND ${productVariants.salePrice} < ${productVariants.regularPrice}
              THEN ${productVariants.salePrice}
              ELSE NULL
            END
          )
        `,
        maxSalePrice: sql<string | null>`
          MAX(
            CASE
              WHEN NULLIF(${productVariants.salePrice}, 0) IS NOT NULL
               AND NULLIF(${productVariants.regularPrice}, 0) IS NOT NULL
               AND ${productVariants.salePrice} < ${productVariants.regularPrice}
              THEN ${productVariants.salePrice}
              ELSE NULL
            END
          )
        `,
      })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.companyId, companyId),
          inArray(productVariants.productId, productIds),
          isNull(productVariants.deletedAt),
          eq(productVariants.isActive, true),
        ),
      )
      .groupBy(productVariants.productId)
      .execute();

    // 2b) Stock aggregate (sellable units at the online-fulfilling
    // location) — same scoping as products.service.ts's listProducts, so
    // the "in stock" signal is consistent across list endpoints.
    const onlineLocationId = await this.resolveOnlineLocationId(
      companyId,
      storeId,
    );

    // Sellable stock per variant is available minus reserved minus the
    // safety-stock buffer, floored at 0 — same formula the admin inventory
    // page and the cart's hard-check use (InventoryStockService,
    // InventoryAvailabilityService.assertAvailable). Summing raw
    // `available` alone (without subtracting reservations) overstates
    // stock for anything with pending unfulfilled orders.
    const stockRows = await this.db
      .select({
        productId: productVariants.productId,
        stock: sql<number>`COALESCE(SUM(
          GREATEST(
            COALESCE(${inventoryItems.available}, 0)
              - COALESCE(${inventoryItems.reserved}, 0)
              - COALESCE(${inventoryItems.safetyStock}, 0),
            0
          )
        ), 0)`,
      })
      .from(productVariants)
      .leftJoin(
        inventoryItems,
        and(
          eq(inventoryItems.companyId, companyId),
          eq(inventoryItems.productVariantId, productVariants.id),
          onlineLocationId
            ? eq(inventoryItems.locationId, onlineLocationId)
            : undefined,
        ),
      )
      .where(
        and(
          eq(productVariants.companyId, companyId),
          inArray(productVariants.productId, productIds),
          isNull(productVariants.deletedAt),
          eq(productVariants.isActive, true),
        ),
      )
      .groupBy(productVariants.productId)
      .execute();

    const stockByProductId = new Map<string, number>();
    for (const r of stockRows) {
      stockByProductId.set(r.productId, Number(r.stock ?? 0));
    }

    const priceByProductId = new Map<
      string,
      {
        minPrice: number | null;
        maxPrice: number | null;
        minSalePrice: number | null;
        maxSalePrice: number | null;
      }
    >();

    for (const r of priceRows) {
      priceByProductId.set(r.productId, {
        minPrice: r.minPrice == null ? null : Number(r.minPrice),
        maxPrice: r.maxPrice == null ? null : Number(r.maxPrice),
        minSalePrice: r.minSalePrice == null ? null : Number(r.minSalePrice),
        maxSalePrice: r.maxSalePrice == null ? null : Number(r.maxSalePrice),
      });
    }

    // 3) Ratings aggregates (approved)
    const ratingRows = await this.db
      .select({
        productId: productReviews.productId,
        ratingCount: sql<number>`COUNT(*)`,
        averageRating: sql<number>`
          COALESCE(ROUND(AVG(${productReviews.rating})::numeric, 2), 0)
        `,
      })
      .from(productReviews)
      .where(
        and(
          eq(productReviews.companyId, companyId),
          inArray(productReviews.productId, productIds),
          eq(productReviews.isApproved, true),
          sql`${productReviews.deletedAt} IS NULL`,
        ),
      )
      .groupBy(productReviews.productId)
      .execute();

    const ratingsByProductId = new Map<
      string,
      { ratingCount: number; averageRating: number }
    >();
    for (const r of ratingRows) {
      ratingsByProductId.set(r.productId, {
        ratingCount: Number(r.ratingCount ?? 0),
        averageRating: Number(r.averageRating ?? 0),
      });
    }

    // 4) Categories — every category a product belongs to, not just the
    // first (the mapper's own `tags` field truncates to one, which is
    // fine for a card badge but not enough to build a filter-pill row
    // across a whole rail of products; slug/parentId ride along so a
    // consumer can build hub-aware filters the same way collection pages
    // already do).
    const catRows = await this.db
      .select({
        productId: productCategories.productId,
        categoryId: categories.id,
        categoryName: categories.name,
        categorySlug: categories.slug,
        categoryParentId: categories.parentId,
      })
      .from(productCategories)
      .innerJoin(
        categories,
        and(
          eq(categories.companyId, productCategories.companyId),
          eq(categories.id, productCategories.categoryId),
          isNull(categories.deletedAt),
        ),
      )
      .where(
        and(
          eq(productCategories.companyId, companyId),
          inArray(productCategories.productId, productIds),
        ),
      )
      .execute();

    const catsByProductId = new Map<
      string,
      { id: string; name: string; slug: string; parentId: string | null }[]
    >();
    for (const r of catRows) {
      const list = catsByProductId.get(r.productId) ?? [];
      list.push({
        id: r.categoryId,
        name: r.categoryName,
        slug: r.categorySlug,
        parentId: r.categoryParentId,
      });
      catsByProductId.set(r.productId, list);
    }

    // 5) Return in requested order
    const out: ProductListRowStoreFront[] = [];
    for (const id of productIds) {
      const base = baseById.get(id);
      if (!base) continue;

      const price = priceByProductId.get(id) ?? {
        minPrice: null,
        maxPrice: null,
        minSalePrice: null,
        maxSalePrice: null,
      };

      const rating = ratingsByProductId.get(id) ?? {
        ratingCount: 0,
        averageRating: 0,
      };

      out.push({
        id: base.id,
        name: base.name,
        slug: base.slug,
        description: base.description ?? null,
        imageUrl: base.imageUrl ?? null,

        minPrice: price.minPrice,
        maxPrice: price.maxPrice,
        minSalePrice: price.minSalePrice,
        maxSalePrice: price.maxSalePrice,

        ratingCount: rating.ratingCount,
        averageRating: rating.averageRating,

        categories: catsByProductId.get(id) ?? [],

        stock: stockByProductId.get(id) ?? 0,
      });
    }

    return out;
  }
}
