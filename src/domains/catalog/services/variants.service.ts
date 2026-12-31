import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  aliasedTable,
  and,
  asc,
  eq,
  gt,
  ilike,
  isNull,
  or,
  sql,
} from 'drizzle-orm';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import {
  companies,
  inventoryItems,
  productImages,
  products,
  productVariants,
  productChannels,
  productCategories,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { trackVariantsAtLocations } from 'src/domains/commerce/inventory/stock-rows';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import { isVideoMime } from '../utils/product-media';
import { CreateVariantInput } from '../input/variants/create-variant.type';
import { UpdateVariantInput } from '../input/variants/update-variant.type';
import { VariantQueryInput } from '../input/variants/variant-query.type';
import { productDimensionUnit } from '../dimension-units';
import {
  generateVariantCombinations,
  ProductOptionWithValues,
} from '../utils/option-combinations';
import { ImagesService } from './images.service';
import { InventoryStockService } from 'src/domains/commerce/inventory/services/inventory-stock.service';
import { StoreVariantQueryInput } from '../input/variants/store-variants.type';
import { CategoriesService } from './categories.service';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import { BarcodeService } from './barcode.service';
import { barcodeStartsWith } from '../barcode-search';
import { POSVariant, POSVariantQuery } from '../input/pos-variant.type';
import { BundleAvailabilityService } from './bundle-availability.service';

@Injectable()
export class VariantsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly auditService: AuditLogService,
    private readonly imagesService: ImagesService,
    private readonly inventoryService: InventoryStockService,
    private readonly categoriesService: CategoriesService,
    private readonly companySettings: CompanySettingsService,
    private readonly barcodeService: BarcodeService,
    private readonly bundles: BundleAvailabilityService,
  ) {}

  // ----------------- Helpers -----------------

  private generateVariantSku(
    productId: string,
    variantId: string,
    options?: {
      option1?: string | null;
      option2?: string | null;
      option3?: string | null;
    },
  ): string {
    const productPrefix = productId.replace(/-/g, '').slice(0, 6).toUpperCase();

    const optionPart = [options?.option1, options?.option2, options?.option3]
      .filter(Boolean)
      .join('-')
      .trim();

    const sanitizedOptions = optionPart
      ? optionPart
          .replace(/[^A-Za-z0-9-]/g, '-') // replace special chars with -
          .replace(/-{2,}/g, '-') // collapse multiple dashes
          .toUpperCase()
      : 'VAR';

    const variantSuffix = variantId.replace(/-/g, '').slice(-6).toUpperCase();

    return `${productPrefix}-${sanitizedOptions}-${variantSuffix}`;
  }

  async assertCompanyExists(companyId: string) {
    const company = await this.db.query.companies.findFirst({
      where: eq(companies.id, companyId),
    });

    if (!company) {
      throw new NotFoundException('Company not found');
    }

    return company;
  }

  async assertProductBelongsToCompany(companyId: string, productId: string) {
    const product = await this.db.query.products.findFirst({
      where: and(eq(products.companyId, companyId), eq(products.id, productId)),
    });

    if (!product) {
      throw new NotFoundException(`Product not found for company ${companyId}`);
    }

    return product;
  }

  async findVariantByIdOrThrow(companyId: string, variantId: string) {
    const variant = await this.db.query.productVariants.findFirst({
      where: and(
        eq(productVariants.companyId, companyId),
        eq(productVariants.id, variantId),
      ),
    });

    if (!variant) {
      throw new NotFoundException(`Variant not found for company ${companyId}`);
    }

    return variant;
  }

  async ensureSkuUnique(
    companyId: string,
    sku: string | undefined,
    excludeVariantId?: string,
  ) {
    if (!sku) return;

    const existing = await this.db
      .select({ id: productVariants.id })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.companyId, companyId),
          eq(productVariants.sku, sku),
        ),
      )
      .execute();

    const conflict = existing.find((v) => v.id !== excludeVariantId);

    if (conflict) {
      throw new ConflictException(
        `SKU "${sku}" already exists for this company`,
      );
    }
  }

  // ----------------- Create -----------------

  /** The unit a product's new variant starts in (see productDimensionUnit). */
  private async productUnit(productId: string) {
    const variants = await this.db
      .select({
        dimensionUnit: productVariants.dimensionUnit,
        length: productVariants.length,
        width: productVariants.width,
        height: productVariants.height,
        updatedAt: productVariants.updatedAt,
      })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.productId, productId),
          isNull(productVariants.deletedAt),
        ),
      )
      .execute();
    return productDimensionUnit(variants);
  }

  async createVariant(
    companyId: string,
    productId: string,
    dto: CreateVariantInput,
    user?: User,
    ip?: string,
  ) {
    await this.assertCompanyExists(companyId);
    await this.assertProductBelongsToCompany(companyId, productId);
    await this.ensureSkuUnique(companyId, dto.sku);

    // In its product's unit unless one is sent.
    const dimensionUnit =
      dto.dimensionUnit ?? (await this.productUnit(productId));

    const [created] = await this.db
      .insert(productVariants)
      .values({
        companyId,
        productId,
        storeId: dto.storeId,
        title: dto.title ?? null,
        sku: dto.sku ?? null,
        barcode: dto.barcode ?? null,

        option1: dto.option1 ?? null,
        option2: dto.option2 ?? null,
        option3: dto.option3 ?? null,

        isActive: dto.isActive ?? true,

        // Pricing
        regularPrice: dto.regularPrice,
        salePrice: dto.salePrice ?? null,
        costPrice: dto.costPrice ?? null,
        currency: dto.currency ?? 'NGN',

        // Dimensions
        weight: dto.weight ?? null,
        length: dto.length ?? null,
        width: dto.width ?? null,
        height: dto.height ?? null,
        dimensionUnit,

        metadata: dto.metadata ?? {},
      })
      .returning()
      .execute();

    await trackVariantsAtLocations(this.db, {
      companyId,
      storeId: created.storeId,
      variantIds: [created.id],
    });

    const hasSale =
      created.salePrice != null && String(created.salePrice).trim() !== '';

    if (hasSale) {
      // load product once to get storeId (or if created has storeId use that)
      const product = await this.db.query.products.findFirst({
        where: and(
          eq(products.companyId, companyId),
          eq(products.id, productId),
        ),
        columns: { storeId: true },
      });

      if (product?.storeId) {
        await this.categoriesService.syncSalesCategoryForProduct({
          companyId,
          storeId: product.storeId,
          productId,
        });
      }
    }

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'create',
        entity: 'product_variant',
        entityId: created.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Created product variant',
        changes: {
          companyId,
          productId,
          variantId: created.id,
          sku: created.sku,
          regularPrice: created.regularPrice,
          salePrice: created.salePrice,
          currency: created.currency,
        },
      });
    }

    await this.companySettings.markOnboardingStep(
      companyId,
      'products_added_complete',
      true,
    );

    return created;
  }

  // ----------------- List / Query -----------------
  async listVariants(companyId: string, query: VariantQueryInput) {
    const { productId, search, isActive, limit = 50, offset = 0 } = query;

    const normalizedSearch = (search ?? '').trim();

    const cacheKey = [
      'products',
      'variants',
      'list',
      'product',
      productId ?? 'any',
      'active',
      typeof isActive === 'boolean' ? String(isActive) : 'any',
      'search',
      normalizedSearch || 'none',
      'limit',
      String(limit),
      'offset',
      String(offset),
    ];

    return this.cache.getOrSetVersioned(companyId, cacheKey, async () => {
      // Unconditional, not tied to the isActive param: a soft-deleted
      // variant (deleteVariant sets deletedAt + isActive: false) should
      // never come back from this listing, active-only filter or not —
      // this is what the admin's product-edit variants table calls with
      // no isActive param at all, so without this it silently included
      // every "deleted" variant.
      const where: any[] = [
        eq(productVariants.companyId, companyId),
        isNull(productVariants.deletedAt),
      ];

      if (productId) {
        where.push(eq(productVariants.productId, productId));
      }

      if (typeof isActive === 'boolean') {
        where.push(eq(productVariants.isActive, isActive));
      }

      if (normalizedSearch) {
        // sku, title or barcode
        const q = `%${normalizedSearch}%`;
        where.push(
          or(
            ilike(productVariants.sku, q),
            ilike(productVariants.title, q),
            barcodeStartsWith(normalizedSearch),
          ),
        );
      }

      // Aggregated per-variant inventory (summed across every location) as
      // a subquery — joining `inventoryItems` directly would fan out one
      // result row per variant PER LOCATION (unique index is on
      // (storeId, productVariantId, locationId)), silently duplicating
      // every variant that has stock at more than one location.
      const inventoryByVariant = this.db
        .select({
          productVariantId: inventoryItems.productVariantId,
          stockQuantity:
            sql<number>`COALESCE(SUM(${inventoryItems.available}), 0)`.as(
              'stock_quantity',
            ),
          lowStockThreshold:
            sql<number>`COALESCE(SUM(${inventoryItems.safetyStock}), 0)`.as(
              'low_stock_threshold',
            ),
        })
        .from(inventoryItems)
        .where(eq(inventoryItems.companyId, companyId))
        .groupBy(inventoryItems.productVariantId)
        .as('inventory_by_variant');

      const rows = await this.db
        .select({
          // ✅ all variant columns
          variant: productVariants,

          // ✅ single variant image (because you enforce 1 image per variant)
          image: {
            id: productImages.id,
            url: productImages.url,
            altText: productImages.altText,
            position: productImages.position,
          },

          // ✅ inventory summed across all of the variant's locations
          inventory: {
            stockQuantity: sql<number>`COALESCE(${inventoryByVariant.stockQuantity}, 0)`,
            lowStockThreshold: sql<number>`COALESCE(${inventoryByVariant.lowStockThreshold}, 0)`,
          },
        })
        .from(productVariants)
        .leftJoin(
          productImages,
          and(
            eq(productImages.companyId, productVariants.companyId),
            eq(productImages.id, productVariants.imageId),
          ),
        )
        .leftJoin(
          inventoryByVariant,
          eq(inventoryByVariant.productVariantId, productVariants.id),
        )
        .where(and(...where))
        .limit(limit)
        .offset(offset)
        .execute();

      return rows;
    });
  }

  async listStoreVariantsForCombobox(
    companyId: string,
    query: StoreVariantQueryInput,
  ) {
    const {
      storeId,
      locationId,
      search,
      isActive,
      limit = 50,
      offset = 0,
      requireStock = true,
    } = query;

    const normalizedSearch = (search ?? '').trim();

    const cacheKey = [
      'products',
      'variants',
      // v3: locationId scoping added — old cached rows under v2 always
      // summed store-wide, so a distinct key is needed once a caller
      // starts asking for a single location's stock.
      // v4: deleted variants and products left out; v3 rows may hold them.
      // v5: search matches the barcode too.
      'store-combobox-v5',
      'store',
      storeId,
      'location',
      locationId ?? 'all',
      'requireStock',
      String(requireStock),
      'active',
      typeof isActive === 'boolean' ? String(isActive) : 'any',
      'search',
      normalizedSearch || 'none',
      'limit',
      String(limit),
      'offset',
      String(offset),
    ];

    return this.cache.getOrSetVersioned(companyId, cacheKey, async () => {
      const where: any[] = [
        eq(productVariants.companyId, companyId),
        eq(productVariants.storeId, storeId),
        // Only active products are sellable — archived/draft must not
        // surface in order or quote item search.
        eq(products.status, 'active'),
        // Nor deleted ones, whatever isActive asks for: a variant deleted
        // when a product's options were rebuilt kept appearing here, and a
        // quote (then its order) took it, with no stock anywhere.
        isNull(productVariants.deletedAt),
        isNull(products.deletedAt),
      ];

      if (typeof isActive === 'boolean') {
        where.push(eq(productVariants.isActive, isActive));
      }

      if (normalizedSearch) {
        const tokens = normalizedSearch
          .split(/\s+/)
          .map((t) => t.trim())
          .filter(Boolean);

        const tokenConditions = tokens.map((token) => {
          const q = `%${token}%`;
          return or(
            ilike(productVariants.sku, q),
            barcodeStartsWith(token),
            ilike(productVariants.title, q),
            ilike(products.name, q),
            sql`concat_ws(' ', ${products.name}, ${productVariants.title}, ${productVariants.sku}) ILIKE ${q}`,
          );
        });

        where.push(and(...tokenConditions));
      }

      const suggestedUnitPriceExpr = sql<number>`
  COALESCE(
    CASE
      WHEN ${productVariants.salePrice} IS NOT NULL
        AND NULLIF(TRIM(${productVariants.salePrice}::text), '')::numeric > 0
      THEN NULLIF(TRIM(${productVariants.salePrice}::text), '')::numeric
      ELSE NULLIF(TRIM(${productVariants.regularPrice}::text), '')::numeric
    END,
    0
  )
`;

      // use 0 as fallback so variants without inventory rows show available: 0
      // when locationId is given, scope to that location only — otherwise
      // sum across every location in the store (existing behaviour).
      const availableExpr = locationId
        ? sql<number>`
            COALESCE(
              MAX(
                CASE WHEN ${inventoryItems.locationId} = ${locationId}
                THEN ${inventoryItems.available}
                ELSE NULL END
              ),
              0
            )
          `
        : sql<number>`COALESCE(SUM(${inventoryItems.available}), 0)`;

      const comboDefaultImages = aliasedTable(productImages, 'default_images');

      const rows = await this.db
        .select({
          id: productVariants.id,
          title: productVariants.title,
          sku: productVariants.sku,
          productName: products.name,
          // Fallback to the product's default image — default variants
          // have no image of their own (same as the POS variant list).
          imageUrl: sql<
            string | null
          >`COALESCE(${productImages.url}, ${comboDefaultImages.url})`,
          suggestedUnitPrice: suggestedUnitPriceExpr,
          available: availableExpr,
        })
        .from(productVariants)
        // leftJoin so variants without inventory rows are still returned
        // when requireStock is false
        .leftJoin(
          inventoryItems,
          and(
            eq(inventoryItems.companyId, productVariants.companyId),
            eq(inventoryItems.productVariantId, productVariants.id),
          ),
        )
        .leftJoin(
          products,
          and(
            eq(products.companyId, productVariants.companyId),
            eq(products.id, productVariants.productId),
          ),
        )
        .leftJoin(
          productImages,
          and(
            eq(productImages.companyId, productVariants.companyId),
            eq(productImages.id, productVariants.imageId),
          ),
        )
        .leftJoin(
          comboDefaultImages,
          and(
            eq(comboDefaultImages.companyId, productVariants.companyId),
            eq(comboDefaultImages.id, products.defaultImageId),
          ),
        )
        .where(and(...where))
        .groupBy(
          productVariants.id,
          productVariants.title,
          productVariants.sku,
          productVariants.regularPrice, // ← add
          productVariants.salePrice, // ← add
          products.name,
          productImages.url,
          comboDefaultImages.url,
        )
        .$dynamic()
        // only enforce stock filter when requireStock is true
        .having(requireStock ? gt(availableExpr, 0) : sql`1=1`)
        .limit(limit)
        .offset(offset)
        .execute();

      return rows.map((r) => ({
        id: r.id,
        title: r.title,
        sku: r.sku ?? null,
        productName: r.productName ?? null,
        imageUrl: r.imageUrl ?? null,
        suggestedUnitPrice: r.suggestedUnitPrice ?? null,
        available: Number(r.available ?? 0),
        // show "0 in stock" label when requireStock is false so user knows
        label: `${r.productName ?? 'Product'} • ${r.title}${r.sku ? ` • ${r.sku}` : ''} • ${Number(r.available ?? 0)} in stock`,
      }));
    });
  }

  async listVariantsForPOS(
    companyId: string,
    query: POSVariantQuery,
  ): Promise<POSVariant[]> {
    const {
      storeId,
      locationId,
      search,
      limit = 50,
      offset = 0,
      includeBundles = false,
    } = query;

    const normalizedSearch = (search ?? '').trim();

    const cacheKey = [
      'products',
      'variants',
      // v5: search matches the barcode too — bumped so a cached v4
      // result for a scanned code (searched without it) isn't served.
      'pos-search-v6',
      'store',
      storeId,
      'location',
      locationId,
      'search',
      normalizedSearch || 'none',
      'limit',
      String(limit),
      'offset',
      String(offset),
      'bundles',
      includeBundles ? 'yes' : 'no',
    ];

    return this.cache.getOrSetVersioned(companyId, cacheKey, async () => {
      const where: any[] = [
        eq(productVariants.companyId, companyId),
        eq(productVariants.storeId, storeId),
        eq(productVariants.isActive, true),
        // Archived/draft products must not be sellable at the counter.
        eq(products.status, 'active'),
        // Product must be explicitly enabled for the POS channel — a
        // product hidden from POS is still fine on the storefront.
        sql`EXISTS (
          SELECT 1 FROM ${productChannels} pc
          WHERE pc.product_id = ${products.id}
            AND pc.channel = 'pos'
        )`,
      ];

      if (normalizedSearch) {
        const tokens = normalizedSearch
          .split(/\s+/)
          .map((t) => t.trim())
          .filter(Boolean);

        const tokenConditions = tokens.map((token) => {
          const q = `%${token}%`;
          // The barcode too: it's what a scanner types, and it can differ
          // from the SKU (renaming a colour changes the SKU, never a
          // printed label's code).
          return or(
            ilike(productVariants.sku, q),
            ilike(productVariants.barcode, q),
            ilike(productVariants.title, q),
            ilike(products.name, q),
            sql`concat_ws(' ', ${products.name}, ${productVariants.title}, ${productVariants.sku}) ILIKE ${q}`,
          );
        });

        where.push(and(...tokenConditions));
      }

      const suggestedUnitPriceExpr = sql<number>`
      COALESCE(
        CASE
          WHEN ${productVariants.salePrice} IS NOT NULL
            AND NULLIF(TRIM(${productVariants.salePrice}::text), '')::numeric > 0
          THEN NULLIF(TRIM(${productVariants.salePrice}::text), '')::numeric
          ELSE NULLIF(TRIM(${productVariants.regularPrice}::text), '')::numeric
        END,
        0
      )
    `;

      // ← available at THIS location only, not global
      const availableAtLocationExpr = sql<number>`
      COALESCE(
        MAX(
          CASE WHEN ${inventoryItems.locationId} = ${locationId}
          THEN ${inventoryItems.available}
          ELSE NULL END
        ),
        0
      )
    `;

      // Default variants usually have no image of their own — fall back to
      // the product's default image so the POS grid isn't full of blanks.
      const defaultImages = aliasedTable(productImages, 'default_images');

      // array_agg + FILTER, not a plain array_agg: without the FILTER a
      // product with zero categories produces [null] (one row from the
      // left join, category_id NULL) instead of an empty array, and the
      // POS grid's category filter would then need to know to treat
      // [null] as "uncategorised" specially.
      const categoryIdsExpr = sql<
        string[]
      >`COALESCE(array_agg(DISTINCT ${productCategories.categoryId}) FILTER (WHERE ${productCategories.categoryId} IS NOT NULL), '{}')`;

      const rows = await this.db
        .select({
          id: productVariants.id,
          title: productVariants.title,
          sku: productVariants.sku,
          barcode: productVariants.barcode,
          productName: products.name,
          imageUrl: sql<
            string | null
          >`COALESCE(MAX(${productImages.url}), MAX(${defaultImages.url}))`,
          suggestedUnitPrice: suggestedUnitPriceExpr,
          available: availableAtLocationExpr,
          categoryIds: categoryIdsExpr,
        })
        .from(productVariants)
        // ← innerJoin to only return variants that EXIST at this location
        .innerJoin(
          inventoryItems,
          and(
            eq(inventoryItems.companyId, productVariants.companyId),
            eq(inventoryItems.productVariantId, productVariants.id),
            eq(inventoryItems.locationId, locationId), // ← key filter
          ),
        )
        .leftJoin(
          products,
          and(
            eq(products.companyId, productVariants.companyId),
            eq(products.id, productVariants.productId),
          ),
        )
        .leftJoin(
          productImages,
          and(
            eq(productImages.companyId, productVariants.companyId),
            eq(productImages.id, productVariants.imageId),
          ),
        )
        .leftJoin(
          defaultImages,
          and(
            eq(defaultImages.companyId, products.companyId),
            eq(defaultImages.id, products.defaultImageId),
          ),
        )
        .leftJoin(
          productCategories,
          and(
            eq(productCategories.companyId, productVariants.companyId),
            eq(productCategories.productId, productVariants.productId),
          ),
        )
        .where(and(...where))
        .groupBy(
          productVariants.id,
          productVariants.title,
          productVariants.sku,
          productVariants.barcode,
          productVariants.regularPrice,
          productVariants.salePrice,
          products.name,
        )
        .having(sql`1=1`) // show all — including 0 stock, UI will warn
        // A fixed order, so paging is stable. Without one Postgres can
        // return the rows in a different order on each request, and the
        // POS app (60 a page) and its offline sync (200 a page) got some
        // variants twice and never got others (2026-11-19).
        .orderBy(
          asc(products.name),
          asc(productVariants.title),
          asc(productVariants.id),
        )
        .limit(limit)
        .offset(offset)
        .execute();

      const variants: POSVariant[] = rows.map((r) => ({
        id: r.id,
        title: r.title,
        sku: r.sku ?? null,
        barcode: r.barcode ?? null,
        productName: r.productName ?? null,
        imageUrl: r.imageUrl ?? null,
        suggestedUnitPrice: r.suggestedUnitPrice ?? null,
        available: Number(r.available ?? 0),
        categoryIds: r.categoryIds ?? [],
        label: `${r.productName ?? 'Product'} • ${r.title}${r.sku ? ` • ${r.sku}` : ''} • ${Number(r.available ?? 0)} in stock`,
      }));

      // Bundles hold no stock of their own, so the join above skips them.
      // They come once, on the first page, priced from their cheapest
      // picks and counted in whole bundles at this shop.
      if (includeBundles && offset === 0) {
        variants.unshift(
          ...(await this.bundleRowsForPOS(
            companyId,
            storeId,
            locationId,
            normalizedSearch,
          )),
        );
      }
      return variants;
    });
  }

  private async bundleRowsForPOS(
    companyId: string,
    storeId: string,
    locationId: string,
    search: string,
  ): Promise<POSVariant[]> {
    const where: any[] = [
      eq(products.companyId, companyId),
      eq(products.storeId, storeId),
      eq(products.productType, 'bundle'),
      eq(products.status, 'active'),
      isNull(products.deletedAt),
      sql`EXISTS (
        SELECT 1 FROM ${productChannels} pc
        WHERE pc.product_id = ${products.id}
          AND pc.channel = 'pos'
      )`,
    ];
    for (const token of search.split(/\s+/).filter(Boolean)) {
      where.push(ilike(products.name, `%${token}%`));
    }

    const defaultImages = aliasedTable(productImages, 'bundle_default_images');
    const bundleRows = await this.db
      .select({
        productId: products.id,
        name: products.name,
        variantId: productVariants.id,
        imageUrl: defaultImages.url,
        categoryIds: sql<
          string[]
        >`COALESCE(array_agg(DISTINCT ${productCategories.categoryId}) FILTER (WHERE ${productCategories.categoryId} IS NOT NULL), '{}')`,
      })
      .from(products)
      .innerJoin(
        productVariants,
        and(
          eq(productVariants.companyId, products.companyId),
          eq(productVariants.productId, products.id),
        ),
      )
      .leftJoin(
        defaultImages,
        and(
          eq(defaultImages.companyId, products.companyId),
          eq(defaultImages.id, products.defaultImageId),
        ),
      )
      .leftJoin(
        productCategories,
        and(
          eq(productCategories.companyId, products.companyId),
          eq(productCategories.productId, products.id),
        ),
      )
      .where(and(...where))
      .groupBy(
        products.id,
        products.name,
        productVariants.id,
        defaultImages.url,
      )
      .orderBy(asc(products.name))
      .limit(100)
      .execute();
    if (!bundleRows.length) return [];

    // One row per bundle (its single placeholder variant).
    const seen = new Set<string>();
    const unique = bundleRows.filter((r) =>
      seen.has(r.productId) ? false : (seen.add(r.productId), true),
    );
    const summaries = await this.bundles.getListingSummaries(
      companyId,
      unique.map((r) => r.productId),
      { locationIds: [locationId] },
    );

    return unique
      .filter((r) => summaries.get(r.productId)?.price)
      .map((r) => {
        const summary = summaries.get(r.productId)!;
        const available = summary.stock;
        return {
          id: r.variantId,
          title: null,
          sku: null,
          barcode: null,
          productName: r.name,
          imageUrl: r.imageUrl ?? null,
          suggestedUnitPrice: summary.price!.min,
          available,
          categoryIds: r.categoryIds ?? [],
          label: `${r.name} • Bundle • ${available} in stock`,
          isBundle: true,
          bundleProductId: r.productId,
        };
      });
  }

  async getVariantById(companyId: string, variantId: string) {
    return this.findVariantByIdOrThrow(companyId, variantId);
  }

  // ----------------- Update -----------------

  async updateVariant(
    companyId: string,
    variantId: string,
    dto: UpdateVariantInput,
    user?: User,
    ip?: string,
  ) {
    const existing = await this.findVariantByIdOrThrow(companyId, variantId);
    if (dto.sku && dto.sku !== existing.sku) {
      await this.ensureSkuUnique(companyId, dto.sku, variantId);
    }

    const nextMetadata: Record<string, any> = {
      ...(existing.metadata ?? {}),
      ...(dto.metadata ?? {}),
    };

    // Kept in step with inventoryItems.safetyStock, which is what the
    // reads actually use. Older products carry this in metadata and some
    // callers still send it, so it stays written rather than dropped.
    if (dto.lowStockThreshold !== undefined) {
      nextMetadata.low_stock_threshold = dto.lowStockThreshold;
    }

    const shouldCreateImage =
      !!dto.imageKey?.trim() || !!dto.base64Image?.trim();
    const shouldAssignExistingImage = !!dto.existingImageId?.trim();

    if (shouldCreateImage && shouldAssignExistingImage) {
      throw new BadRequestException(
        'Provide either a new image or an existing image id, not both',
      );
    }

    // Either field alone must be saveable, and neither may clobber the
    // other. The table edits stock and the low-stock threshold as
    // separate cells, so a request usually carries one of them — and
    // passing `?? 0` for the absent one silently reset it.
    //
    // lowStockThreshold and safetyStock are the same figure under two
    // names: the admin table reads inventoryItems.safetyStock, so a
    // threshold written only to variant metadata never showed up.
    const nextSafetyStock =
      dto.safetyStock ?? dto.lowStockThreshold ?? undefined;
    const shouldUpdateStock =
      dto.stockQuantity !== undefined || nextSafetyStock !== undefined;

    const nextSalePrice = dto.removeSalePrice
      ? null
      : dto.salePrice === undefined
        ? existing.salePrice
        : dto.salePrice;

    const result = await this.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(productVariants)
        .set({
          title: dto.title ?? existing.title,
          sku: dto.sku ?? existing.sku,
          barcode: dto.barcode ?? existing.barcode,

          option1: dto.option1 ?? existing.option1,
          option2: dto.option2 ?? existing.option2,
          option3: dto.option3 ?? existing.option3,

          regularPrice:
            dto.regularPrice === undefined
              ? existing.regularPrice
              : dto.regularPrice,
          salePrice: nextSalePrice,
          // undefined leaves it alone; null clears it. A merchant who
          // never sets a cost keeps null, and margin reporting skips
          // those lines rather than treating them as free stock.
          costPrice:
            dto.costPrice === undefined ? existing.costPrice : dto.costPrice,

          weight: dto.weight ?? existing.weight,
          length: dto.length ?? existing.length,
          width: dto.width ?? existing.width,
          height: dto.height ?? existing.height,
          dimensionUnit: dto.dimensionUnit ?? existing.dimensionUnit,

          metadata: nextMetadata,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(productVariants.companyId, companyId),
            eq(productVariants.id, variantId),
          ),
        )
        .returning()
        .execute();

      if (!updated) throw new NotFoundException('Variant not found');

      // 2) image
      let createdImage: any = null;
      if (shouldCreateImage) {
        createdImage = await this.imagesService.createImage(
          companyId,
          existing.productId,
          {
            variantId: updated.id,

            // ✅ new
            imageKey: dto.imageKey,
            imageUrl: dto.imageUrl,

            // ✅ legacy
            base64Image: dto.base64Image,

            altText: dto.imageAltText,
            fileName: dto.imageFileName,
            mimeType: dto.imageMimeType,
            position: dto.imagePosition,
          },
          user,
          ip,
          { tx, skipCacheBump: true, skipAudit: true },
        );
      } else if (shouldAssignExistingImage) {
        // Point this variant at a photo already on the product's
        // gallery instead of uploading a new one — no new productImages
        // row, just repointing the FK.
        const existingImage = await tx.query.productImages.findFirst({
          where: and(
            eq(productImages.companyId, companyId),
            eq(productImages.productId, existing.productId),
            eq(productImages.id, dto.existingImageId!),
          ),
        });

        if (!existingImage) {
          throw new NotFoundException(
            'Image not found on this product’s gallery',
          );
        }
        if (isVideoMime(existingImage.mimeType)) {
          throw new BadRequestException('A video can’t be a variant’s image');
        }

        await tx
          .update(productVariants)
          .set({ imageId: existingImage.id, updatedAt: new Date() })
          .where(
            and(
              eq(productVariants.companyId, companyId),
              eq(productVariants.id, updated.id),
            ),
          );
      }

      // 3) stock
      let inventoryRow: any = null;
      if (shouldUpdateStock) {
        // Current levels for whatever this request did not send, so
        // editing one cell leaves the other where it was. setInventoryLevel
        // takes absolute values, so both have to be supplied every time.
        const [currentLevel] = await tx
          .select({
            available: inventoryItems.available,
            safetyStock: inventoryItems.safetyStock,
          })
          .from(inventoryItems)
          .where(
            and(
              eq(inventoryItems.companyId, companyId),
              eq(inventoryItems.productVariantId, updated.id),
            ),
          )
          .limit(1)
          .execute();

        inventoryRow = await this.inventoryService.setInventoryLevel(
          companyId,
          updated.id,
          dto.stockQuantity ?? currentLevel?.available ?? 0,
          nextSafetyStock ?? currentLevel?.safetyStock ?? 0,
          user,
          ip,
          { tx, skipCacheBump: true, skipAudit: true },
        );
      }

      return { updated, createdImage, inventoryRow };
    });

    const pricingTouched =
      dto.salePrice !== undefined || dto.removeSalePrice === true;

    if (pricingTouched) {
      const product = await this.db.query.products.findFirst({
        where: and(
          eq(products.companyId, companyId),
          eq(products.id, existing.productId),
        ),
        columns: { storeId: true },
      });

      if (product?.storeId) {
        await this.categoriesService.syncSalesCategoryForProduct({
          companyId,
          storeId: product.storeId,
          productId: existing.productId,
        });
      }
    }

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'product_variant',
        entityId: result.updated.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Updated product variant (fields + optional image + stock)',
        changes: {
          companyId,
          productId: existing.productId,
          variantId: result.updated.id,
          imageCreated: !!result.createdImage,
          stockUpdated: !!result.inventoryRow,
        },
      });
    }

    await this.companySettings.markOnboardingStep(
      companyId,
      'products_added_complete',
      true,
    );

    return result.updated;
  }

  // ----------------- Bulk-assign image by option value -----------------
  // "Set this photo for every variant where Colour = Blood Orange" — one
  // click instead of picking the same gallery photo once per size.
  async bulkAssignImageByOptionValue(
    companyId: string,
    productId: string,
    imageId: string,
    optionValue: string,
    user?: User,
    ip?: string,
  ) {
    await this.assertProductBelongsToCompany(companyId, productId);

    const image = await this.db.query.productImages.findFirst({
      where: and(
        eq(productImages.companyId, companyId),
        eq(productImages.productId, productId),
        eq(productImages.id, imageId),
      ),
    });

    if (!image) {
      throw new NotFoundException('Image not found on this product’s gallery');
    }
    if (isVideoMime(image.mimeType)) {
      throw new BadRequestException('A video can’t be a variant’s image');
    }

    const value = optionValue.trim();

    const updatedVariants = await this.db
      .update(productVariants)
      .set({ imageId: image.id, updatedAt: new Date() })
      .where(
        and(
          eq(productVariants.companyId, companyId),
          eq(productVariants.productId, productId),
          sql`${productVariants.deletedAt} IS NULL`,
          or(
            eq(productVariants.option1, value),
            eq(productVariants.option2, value),
            eq(productVariants.option3, value),
          ),
        ),
      )
      .returning({ id: productVariants.id })
      .execute();

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'product_variant',
        entityId: productId,
        userId: user.id,
        ipAddress: ip,
        details: 'Bulk-assigned image to variants by option value',
        changes: {
          companyId,
          productId,
          imageId,
          optionValue: value,
          variantsUpdated: updatedVariants.length,
        },
      });
    }

    return { updatedCount: updatedVariants.length };
  }

  // ----------------- Delete (soft) -----------------

  async deleteVariant(
    companyId: string,
    variantId: string,
    user?: User,
    ip?: string,
  ) {
    const existing = await this.findVariantByIdOrThrow(companyId, variantId);

    const [deleted] = await this.db
      .update(productVariants)
      .set({
        deletedAt: new Date(),
        isActive: false,
      })
      .where(
        and(
          eq(productVariants.companyId, companyId),
          eq(productVariants.id, variantId),
        ),
      )
      .returning()
      .execute();

    if (!deleted) {
      throw new NotFoundException('Variant not found');
    }

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'delete',
        entity: 'product_variant',
        entityId: variantId,
        userId: user.id,
        ipAddress: ip,
        details: 'Soft deleted product variant',
        changes: {
          companyId,
          productId: existing.productId,
          variantId,
          sku: existing.sku,
        },
      });
    }

    return { success: true };
  }

  // ----------------- Generate Variants from Options -----------------
  async generateVariantsForProduct(
    companyId: string,
    productId: string,
    user?: User,
    ip?: string,
  ) {
    const product = await this.assertProductBelongsToCompany(
      companyId,
      productId,
    );

    const opts = await this.db.query.productOptions.findMany({
      where: (fields, { and, eq }) =>
        and(eq(fields.companyId, companyId), eq(fields.productId, productId)),
      with: { values: true },
    });

    const optionsWithValues: ProductOptionWithValues[] = opts
      .filter((opt) => opt.values && opt.values.length > 0)
      .map((opt) => ({
        id: opt.id,
        name: opt.name,
        position: opt.position,
        values: opt.values.map((v) => ({ id: v.id, value: v.value })),
      }));

    if (optionsWithValues.length === 0) return [];

    const combinations = generateVariantCombinations(optionsWithValues);
    if (combinations.length === 0) return [];

    // Only count non-deleted variants as "already exists" — otherwise a
    // soft-deleted variant (e.g. from deleteOption) permanently blocks
    // regenerating that same option combination, since its combo key
    // would still match and get filtered out below.
    const existingVariants = await this.db.query.productVariants.findMany({
      where: (fields, { and, eq, isNull }) =>
        and(
          eq(fields.companyId, companyId),
          eq(fields.productId, productId),
          isNull(fields.deletedAt),
        ),
    });

    const makeKey = (
      opt1?: string | null,
      opt2?: string | null,
      opt3?: string | null,
    ) => `${opt1 ?? ''}||${opt2 ?? ''}||${opt3 ?? ''}`;

    const existingKeys = new Set(
      existingVariants.map((v) => makeKey(v.option1, v.option2, v.option3)),
    );

    const newCombinations = combinations.filter((combo) => {
      const key = makeKey(combo.option1, combo.option2, combo.option3);
      return !existingKeys.has(key);
    });

    if (newCombinations.length === 0) return [];

    // New sizes stay in the unit the product's variants already use.
    const dimensionUnit = productDimensionUnit(
      existingVariants.map((v) => ({
        dimensionUnit: v.dimensionUnit,
        length: v.length,
        width: v.width,
        height: v.height,
        updatedAt: v.updatedAt,
      })),
    );

    // 5. Insert missing variants
    const inserted = await this.db
      .insert(productVariants)
      .values(
        newCombinations.map((combo) => ({
          companyId,
          productId,
          storeId: product.storeId,
          regularPrice: '0',
          title: combo.title,
          sku: null,
          barcode: null,
          option1: combo.option1 ?? null,
          option2: combo.option2 ?? null,
          option3: combo.option3 ?? null,
          isActive: true,
          weight: null,
          length: null,
          width: null,
          height: null,
          dimensionUnit,
          metadata: {},
        })),
      )
      .returning()
      .execute();

    // ✅ Auto-generate SKUs now that we have variant IDs
    const withSkus = await Promise.all(
      inserted.map(async (variant) => {
        const autoSku = this.generateVariantSku(productId, variant.id, {
          option1: variant.option1,
          option2: variant.option2,
          option3: variant.option3,
        });

        const [updated] = await this.db
          .update(productVariants)
          .set({ sku: autoSku, updatedAt: new Date() })
          .where(
            and(
              eq(productVariants.companyId, companyId),
              eq(productVariants.id, variant.id),
            ),
          )
          .returning()
          .execute();

        return updated;
      }),
    );

    await trackVariantsAtLocations(this.db, {
      companyId,
      storeId: product.storeId,
      variantIds: inserted.map((v) => v.id),
    });

    // Auto-generate barcodes non-blocking — after SKUs are set, and
    // only for merchants who use barcodes at all. Each call renders a
    // PNG and uploads it to S3, so a 20-variant product was 20 renders
    // and 20 uploads for a shop that will never print a label. Turning the
    // plugin on later does not retroactively create these — the bulk
    // generate endpoint (skipExisting) is the catch-up.
    if (await this.companySettings.isPluginEnabled(companyId, 'barcodes')) {
      for (const variant of withSkus) {
        this.barcodeService
          .generateForVariant(companyId, variant.id)
          .catch(console.error);
      }
    }

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'create',
        entity: 'product_variants',
        entityId: productId,
        userId: user.id,
        ipAddress: ip,
        details: 'Generated variants from options',
        changes: {
          companyId,
          productId,
          generatedCount: inserted.length,
        },
      });
    }

    return withSkus;
  }
}
