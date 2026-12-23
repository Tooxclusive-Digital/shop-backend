// src/modules/catalog/products.service.ts
import { BoughtByService } from './bought-by.service';
import { reviewsPluginOn } from 'src/domains/reviews/reviews-plugin.sql';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, ilike, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import {
  ADDED_UP_SELLABLE,
  ONLINE_SELLABLE,
  productAddedUpSellable,
  productOnlineSellable,
} from 'src/domains/commerce/inventory/online-stock';
import { isUUID } from 'class-validator';
import { DEFAULT_DIMENSION_UNIT } from '../dimension-units';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import {
  companies,
  products,
  productCategories,
  categories,
  productLinks,
  ProductLinkType,
  inventoryItems,
  productVariants,
  productImages,
  productReviews,
  productOptions,
  productOptionValues,
  media,
  bundleComponents as bundleComponentsTable,
  productChannels,
  stores,
  productStatusEnum,
} from 'src/infrastructure/drizzle/schema';
import { salesChannelEnum } from 'src/infrastructure/drizzle/schema/enum.schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import { slugify } from '../utils/slugify';
import { AssignProductCategoriesInput } from '../input/products/assign-categories.type';
import { CreateProductInput } from '../input/products/create-product.type';
import { ProductQueryInput } from '../input/products/product-query.type';
import { UpdateProductInput } from '../input/products/update-product.type';
import { CategoriesService } from './categories.service';
import { decodeCursor } from 'src/infrastructure/pagination/cursor';
import { LinkedProductsService } from './linked-products.service';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import {
  buildDiscountAwarePriceHtml,
  mapProductToCollectionListResponse,
  mapProductAttributes,
  mapVariantToWooLike,
} from '../mappers/product.mapper';
import { InventoryStockService } from 'src/domains/commerce/inventory/services/inventory-stock.service';
import { BarcodeService } from './barcode.service';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import { BundleAvailabilityService } from './bundle-availability.service';
import { shopperSearchSql } from './shopper-search-sql';
import { InventoryAvailabilityService } from 'src/domains/commerce/inventory/services/inventory-availability.service';
import { trackVariantsAtLocations } from 'src/domains/commerce/inventory/stock-rows';
import {
  assertVideoMimeAllowed,
  assertVideoObjectWithinLimit,
  galleryPositions,
  isVideoMime,
  maxProductPhotos,
  mediaExtension,
  photosOnly,
  pickDefaultPhoto,
} from '../utils/product-media';

type CollectionCategory = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  imageUrl: string | null;
  afterContentHtml: string | null;
  metaTitle: string | null;
  metaDescription: string | null;
  imageAltText: string | null;
};

type CollectionResponse<TProduct> = {
  category: CollectionCategory | null;
  products: TProduct[];
};

/**
 * Products linked to any of these categories. EXISTS rather than a join,
 * so a product filed under both a category and its subcategory is still
 * one row.
 */
function inAnyCategory(categoryIds: string[]) {
  return sql`EXISTS (
    SELECT 1 FROM ${productCategories} pc
    WHERE pc.product_id = ${products.id}
      AND pc.category_id IN (${sql.join(
        categoryIds.map((id) => sql`${id}`),
        sql`, `,
      )})
  )`;
}

@Injectable()
export class ProductsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly auditService: AuditLogService,
    private readonly categoryService: CategoriesService,
    private readonly linkedProductsService: LinkedProductsService,
    private readonly aws: AwsService,
    private readonly inventoryService: InventoryStockService,
    private readonly barcodeService: BarcodeService,
    private readonly companySettings: CompanySettingsService,
    private readonly boughtBy: BoughtByService,
    private readonly bundleAvailabilityService: BundleAvailabilityService,
    private readonly inventoryAvailability: InventoryAvailabilityService,
  ) {}

  // ----------------- Helpers -----------------

  // Storefront stock displays must reflect what online checkout can actually
  // draw from (the store's locations that ship online orders, see
  // pickOnlineOrigin) — not a sum across every location, which also counts
  // shop stock the storefront customer can never buy against. Empty means
  // no location filter (old, wider behavior), so a store with every
  // location switched off doesn't hard-crash catalog browsing.
  private async resolveOnlineLocationIds(
    companyId: string,
    storeId: string,
  ): Promise<string[]> {
    return this.inventoryAvailability.getOnlineLocationIds(companyId, storeId);
  }

  /**
   * Where a product list counts stock: the one location asked for (the
   * Expo app sends the person's working location), or by default the
   * locations online checkout fulfils from.
   */
  private async stockLocationIds(
    companyId: string,
    storeId: string,
    locationId?: string,
  ): Promise<string[]> {
    if (locationId) return [locationId];
    return this.resolveOnlineLocationIds(companyId, storeId);
  }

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

  async findProductByIdOrThrow(companyId: string, productId: string) {
    const product = await this.db.query.products.findFirst({
      where: and(eq(products.companyId, companyId), eq(products.id, productId)),
      with: {
        // basic relations; you can extend this as needed
        variants: { where: isNull(productVariants.deletedAt) },
        images: true,
        productCategories: true,
      },
    });

    if (!product) {
      throw new NotFoundException(`Product not found for company ${companyId}`);
    }

    return product;
  }

  async ensureSlugUnique(companyId: string, slug: string, excludeId?: string) {
    const existing = await this.db
      .select({ id: products.id })
      .from(products)
      .where(and(eq(products.companyId, companyId), eq(products.slug, slug)))
      .execute();

    const conflict = existing.find((p) => p.id !== excludeId);

    if (conflict) {
      throw new ConflictException(`Slug "${slug}" already exists for company`);
    }
  }

  /**
   * Resolves a slug conflict by appending "-2", "-3", etc. instead of
   * rejecting the request — a duplicate product name (e.g. two "MacBook Pro
   * 16" drafts) shouldn't block creation/rename.
   */
  private async generateUniqueSlug(
    companyId: string,
    baseSlug: string,
    excludeId?: string,
  ): Promise<string> {
    // One query fetches every slug that could collide (the base and any
    // "-N" variant), then the first free candidate is picked in memory —
    // instead of probing candidates one DB round-trip at a time.
    const rows = await this.db
      .select({ id: products.id, slug: products.slug })
      .from(products)
      .where(
        and(
          eq(products.companyId, companyId),
          ilike(products.slug, `${baseSlug}%`),
        ),
      )
      .execute();

    const taken = new Set(
      rows.filter((r) => r.id !== excludeId).map((r) => r.slug),
    );

    if (!taken.has(baseSlug)) return baseSlug;

    for (let suffix = 2; suffix < 1000; suffix++) {
      const candidate = `${baseSlug}-${suffix}`;
      if (!taken.has(candidate)) return candidate;
    }

    throw new ConflictException(
      `Could not generate a unique slug for "${baseSlug}"`,
    );
  }

  private sanitizeFileName(name?: string | null) {
    const raw = (name ?? '').trim();
    if (!raw) return null;

    return raw
      .replace(/[/\\]/g, '-') // prevent paths
      .replace(/\s+/g, '-') // spaces -> dashes
      .replace(/[^a-zA-Z0-9._-]/g, ''); // drop unsafe chars
  }

  private extractStorageKeyFromUrl(url?: string | null) {
    if (!url) return null;
    try {
      const u = new URL(url);
      return u.pathname.replace(/^\//, '');
    } catch {
      return null;
    }
  }

  // ----------------- Create -----------------
  private assertS3KeyAllowed(companyId: string, key: string) {
    // enforce a strict prefix so users can't attach random S3 objects
    // choose your convention; example:
    const prefix = `companies/${companyId}/products/`;
    if (!key.startsWith(prefix)) {
      throw new BadRequestException('Invalid image key');
    }
    if (key.includes('..')) {
      throw new BadRequestException('Invalid image key');
    }
  }

  private async createProductImageFromS3Key(opts: {
    tx: any;
    companyId: string;
    product: { id: string };
    image: {
      key: string; // tmp key or final key
      mimeType?: string;
      fileName?: string;
      altText?: string;
      position?: number;
    };
  }) {
    const { tx, companyId, product, image } = opts;

    this.assertS3KeyAllowed(companyId, image.key);

    // ensure object exists
    await this.aws.assertObjectExists(image.key);

    let size: number | null = null;
    if (isVideoMime(image.mimeType)) {
      assertVideoMimeAllowed(image.mimeType);
      size = await assertVideoObjectWithinLimit(this.aws, image.key);
    }

    // Uploads now go straight to where they're kept. A tmp/ key is one
    // presigned before that change, still moved under the product.
    const isTmp = image.key.includes('/tmp/');
    const finalKey = isTmp
      ? `companies/${companyId}/products/${product.id}/${image.fileName ?? `img-${Date.now()}`}`
      : image.key;

    const moved = isTmp
      ? await this.aws.moveObject({
          fromKey: image.key,
          toKey: finalKey,
        })
      : { key: finalKey, url: this.aws.publicUrlForKey(finalKey) };

    // Insert DB row
    const [row] = await tx
      .insert(productImages)
      .values({
        companyId,
        productId: product.id,
        variantId: null,
        fileName: image.fileName ?? null,
        mimeType: image.mimeType ?? null,
        // size/width/height can be filled later if you want (a video's
        // size is known from its upload check)
        size,
        url: moved.url,
        altText: image.altText ?? null,
        position: image.position ?? 1,
        storageKey: moved.key, // ✅ if you add this column
      })
      .returning({ id: productImages.id })
      .execute();

    return row;
  }

  //////////////////////////////////////////////////////
  // 4) Update createProduct(): accept keys/urls        //
  //////////////////////////////////////////////////////
  async createProduct(
    companyId: string,
    dto: CreateProductInput,
    user?: User,
    ip?: string,
  ) {
    await this.assertCompanyExists(companyId);

    const slug = await this.generateUniqueSlug(
      companyId,
      slugify(dto.slug ?? dto.name),
    );

    const uniqueCategoryIds = Array.from(new Set(dto.categoryIds ?? []));
    const linksByType = dto.links ?? {};

    // ✅ Enforce max images based on productType
    // Variable products need headroom for one photo per colour/variant,
    // assigned via the variant image picker — not just a single shared photo.
    const productType = dto.productType ?? 'simple';
    const maxImages = maxProductPhotos(productType);

    // The one video a product may have doesn't count towards its photos.
    const photoCount = (dto.images ?? []).filter(
      (img) => !isVideoMime(img.mimeType),
    ).length;
    if (photoCount > maxImages) {
      throw new BadRequestException(`Too many images. Max is ${maxImages}.`);
    }

    const safeDefaultIndex = dto.defaultImageIndex ?? 0;

    // ✅ If simple product or bundle, ensure SKU uniqueness (if provided)
    // (Matches createVariant() behavior)
    if (
      (productType === 'simple' || productType === 'bundle') &&
      dto.sku?.trim()
    ) {
      await this.ensureSkuUnique(companyId, dto.sku.trim());
    }

    // We’ll use this to decide if we need to sync the sales category after creation
    const shouldSyncSalesCategory =
      productType === 'simple' &&
      dto.salePrice != null &&
      String(dto.salePrice).trim() !== '';

    const created = await this.db.transaction(async (tx) => {
      // 1) Create product shell
      const [product] = await tx
        .insert(products)
        .values({
          companyId,
          storeId: dto.storeId,
          name: dto.name,
          description: dto.description ?? null,
          slug,
          status: dto.status ?? 'draft',
          productType,
          isGiftCard: dto.isGiftCard ?? false,
          seoTitle: dto.seoTitle ?? null,
          moq: dto.moq ?? 1,
          seoDescription: dto.seoDescription ?? null,
          metadata: dto.metadata ?? {},
        })
        .returning()
        .execute();

      // Seed sales-channel rows. Defaults to every channel (matches the
      // old behavior where status='active' alone made a product sellable
      // everywhere) unless the caller explicitly picked a subset.
      const channels =
        dto.channels && dto.channels.length > 0
          ? dto.channels
          : (salesChannelEnum.enumValues as unknown as typeof dto.channels);

      if (channels && channels.length > 0) {
        await tx.insert(productChannels).values(
          channels.map((channel) => ({
            companyId,
            productId: product.id,
            channel,
          })),
        );
      }

      let defaultImageId: string | null = null;

      // 2) Images (product-level images from S3 key)
      if (dto.images?.length) {
        const inserted: Array<{ id: string; isVideo: boolean }> = [];
        const media = dto.images.map((image) => ({
          isVideo: isVideoMime(image.mimeType),
          position: image.position,
        }));
        const positions = galleryPositions(media);

        for (let i = 0; i < dto.images.length; i++) {
          const image = dto.images[i];
          const position = positions[i];

          const resolvedKey =
            image.key ??
            (image.url ? this.aws.extractKeyFromUrl(image.url) : null);
          if (!resolvedKey) {
            throw new BadRequestException('Image must include key or url');
          }

          const img = await this.createProductImageFromS3Key({
            tx,
            companyId,
            product,
            image: {
              key: resolvedKey,
              mimeType: image.mimeType,
              fileName: image.fileName,
              altText: image.altText,
              position,
            },
          });

          inserted.push({ id: img.id, isVideo: media[i].isVideo });
        }

        const chosen = pickDefaultPhoto(inserted, safeDefaultIndex);
        defaultImageId = chosen?.id ?? null;

        if (chosen) {
          await tx
            .update(products)
            .set({ defaultImageId: chosen.id, updatedAt: new Date() })
            .where(
              and(
                eq(products.companyId, companyId),
                eq(products.id, product.id),
              ),
            );
        }
      }

      // 3) Categories
      if (uniqueCategoryIds.length) {
        await this.categoryService.assertCategoriesBelongToCompany(
          companyId,
          uniqueCategoryIds,
        );

        await tx
          .insert(productCategories)
          .values(
            uniqueCategoryIds.map((categoryId) => ({
              companyId,
              productId: product.id,
              categoryId,
            })),
          )
          .execute();
      }

      // 4) Linked products
      const allLinkedIds: string[] = [];
      for (const ids of Object.values(linksByType)) {
        if (Array.isArray(ids)) allLinkedIds.push(...ids);
      }

      const uniqueAllLinkedIds = Array.from(
        new Set(allLinkedIds.filter((id) => id && id !== product.id)),
      );

      if (uniqueAllLinkedIds.length) {
        await this.linkedProductsService.assertProductsBelongToCompany(
          companyId,
          uniqueAllLinkedIds,
        );

        const rowsToInsert: (typeof productLinks.$inferInsert)[] = [];

        for (const [linkType, ids] of Object.entries(linksByType) as Array<
          [ProductLinkType, string[]]
        >) {
          if (!ids?.length) continue;

          const cleaned = Array.from(
            new Set(ids.filter((id) => id && id !== product.id)),
          );

          cleaned.forEach((linkedProductId, index) => {
            rowsToInsert.push({
              companyId,
              productId: product.id,
              linkedProductId,
              linkType,
              position: index + 1,
            });
          });
        }

        if (rowsToInsert.length) {
          await tx.insert(productLinks).values(rowsToInsert).execute();
        }
      }

      // 5) ✅ If SIMPLE: create default variant + inventory
      if (productType === 'simple') {
        // Variant metadata: keep it separate from product metadata
        const variantMetadata: Record<string, any> = {};
        if (dto.lowStockThreshold !== undefined) {
          // follow your existing convention used in updateVariant()
          variantMetadata.low_stock_threshold = dto.lowStockThreshold;
        }

        const [variant] = await tx
          .insert(productVariants)
          .values({
            companyId,
            productId: product.id,
            storeId: dto.storeId,
            imageId: defaultImageId,
            // Simple product default variant
            title: null,
            sku: dto.sku?.trim() ? dto.sku.trim() : null,
            barcode: dto.barcode?.trim() ? dto.barcode.trim() : null,

            option1: null,
            option2: null,
            option3: null,

            isActive: true,

            // Pricing
            regularPrice: dto.regularPrice ?? '0',
            salePrice: dto.salePrice?.trim() ? dto.salePrice.trim() : null,
            // A simple product's pricing lives on its default variant,
            // so cost does too — one place for every product shape.
            costPrice: dto.costPrice?.trim() ? dto.costPrice.trim() : null,
            currency: 'NGN',

            // Dimensions
            weight: dto.weight?.trim() ? dto.weight.trim() : null,
            length: dto.length?.trim() ? dto.length.trim() : null,
            width: dto.width?.trim() ? dto.width.trim() : null,
            height: dto.height?.trim() ? dto.height.trim() : null,
            dimensionUnit: dto.dimensionUnit ?? DEFAULT_DIMENSION_UNIT,

            metadata: variantMetadata,
          })
          .returning()
          .execute();

        // ✅ Auto-generate SKU if not provided
        if (!variant.sku) {
          const autoSku = this.generateVariantSku(product.id, variant.id);
          await tx
            .update(productVariants)
            .set({ sku: autoSku, updatedAt: new Date() })
            .where(eq(productVariants.id, variant.id))
            .execute();
        }

        // Inventory is managed via inventoryService in your system
        // Use the same semantics as updateVariant: stockQuantity + safetyStock
        const stockQty =
          dto.stockQuantity !== undefined &&
          String(dto.stockQuantity).trim() !== ''
            ? Number(dto.stockQuantity)
            : 0;

        const safetyStock =
          dto.lowStockThreshold !== undefined &&
          String(dto.lowStockThreshold).trim() !== ''
            ? Number(dto.lowStockThreshold)
            : 0;

        // If your inventory service expects numbers, this is fine.
        // If it expects strings, adjust accordingly.
        await this.inventoryService.setInventoryLevel(
          companyId,
          variant.id,
          stockQty,
          safetyStock,
          user,
          ip,
          { tx, skipCacheBump: true, skipAudit: true },
        );

        await trackVariantsAtLocations(tx, {
          companyId,
          storeId: dto.storeId,
          variantIds: [variant.id],
        });
      }

      // 6) ✅ If BUNDLE: create its own sellable variant (no inventory —
      // availability is computed from components) + the bundle_items rows.
      if (productType === 'bundle') {
        const [variant] = await tx
          .insert(productVariants)
          .values({
            companyId,
            productId: product.id,
            storeId: dto.storeId,
            imageId: defaultImageId,

            title: null,
            sku: dto.sku?.trim() ? dto.sku.trim() : null,
            barcode: null,

            option1: null,
            option2: null,
            option3: null,

            isActive: true,

            regularPrice: dto.regularPrice ?? '0',
            salePrice: dto.salePrice?.trim() ? dto.salePrice.trim() : null,
            // A simple product's pricing lives on its default variant,
            // so cost does too — one place for every product shape.
            costPrice: dto.costPrice?.trim() ? dto.costPrice.trim() : null,
            currency: 'NGN',

            metadata: {},
          })
          .returning()
          .execute();

        if (!variant.sku) {
          const autoSku = this.generateVariantSku(product.id, variant.id);
          await tx
            .update(productVariants)
            .set({ sku: autoSku, updatedAt: new Date() })
            .where(eq(productVariants.id, variant.id))
            .execute();
        }

        // Components (and the borrowed thumbnail image) are set afterwards
        // via BundleComponentsService.setBundleComponents, once this
        // product — and its variant — exist.
      }

      return product;
    });

    // ✅ After TX: sync sales category if simple product was created with a sale price
    if (shouldSyncSalesCategory) {
      // we already have dto.storeId, no need to re-load product
      await this.categoryService.syncSalesCategoryForProduct({
        companyId,
        storeId: dto.storeId,
        productId: created.id,
      });
    }

    await this.cache.bumpCompanyVersion(companyId);

    // Auto-generate barcode for simple product after TX + cache bump,
    // and only for merchants who use barcodes at all — each call renders
    // a PNG and uploads it to S3. Turning the plugin on later does not
    // retroactively create these — the bulk generate endpoint
    // (skipExisting) is the catch-up.
    if (
      productType === 'simple' &&
      (await this.companySettings.isPluginEnabled(companyId, 'barcodes'))
    ) {
      // Load the variant we just created to get its ID
      const variant = await this.db.query.productVariants.findFirst({
        where: and(
          eq(productVariants.companyId, companyId),
          eq(productVariants.productId, created.id),
        ),
        columns: { id: true },
      });

      if (variant) {
        // Non-blocking — barcode failure never affects product creation
        this.barcodeService
          .generateForVariant(companyId, variant.id)
          .catch(console.error);
      }
    }

    if (user && ip) {
      await this.auditService.logAction({
        action: 'create',
        entity: 'product',
        entityId: created.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Created product',
        changes: {
          companyId,
          productId: created.id,
          name: created.name,
          status: created.status,
          productType,
          categoryIds: uniqueCategoryIds,
          links: dto.links ?? {},
          imagesCount: dto.images?.length ?? 0,
          defaultImageIndex: safeDefaultIndex,

          // ✅ Helpful for audits when simple products include pricing/inventory
          ...(productType === 'simple'
            ? {
                sku: dto.sku ?? null,
                regularPrice: dto.regularPrice ?? '0',
                salePrice: dto.salePrice ?? null,
                costPrice: dto.costPrice ?? null,
                stockQuantity: dto.stockQuantity ?? null,
                lowStockThreshold: dto.lowStockThreshold ?? null,
              }
            : {}),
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

  // ----------------- Bundles -----------------

  /**
   * Replaces the full component list for an existing bundle product.
   * (Bundle price/SKU are just the bundle's default variant — update
   * those via the normal variant-update path.)
   */
  // ----------------- Read / Query -----------------

  // Admin panel
  /**
   * One grouped-count pass for all product tabs (all/active/archived),
   * instead of the admin UI firing a separate listProductsAdmin() call
   * per tab just to read `total`.
   *
   * Mirrors listProductsAdmin's status semantics: "archived" means
   * deletedAt IS NOT NULL regardless of the status column, so it needs
   * its own count rather than being folded into the status GROUP BY.
   */
  async getStatusCounts(
    companyId: string,
    filters: { storeId?: string; search?: string; categoryId?: string },
  ) {
    const { storeId, search } = filters;

    const baseWhere = [eq(products.companyId, companyId)];
    if (storeId) baseWhere.push(eq(products.storeId, storeId));
    if (search) baseWhere.push(ilike(products.name, `%${search}%`));

    const [nonArchivedRows, [{ count: archivedCount }]] = await Promise.all([
      this.db
        .select({
          status: products.status,
          count: sql<number>`count(distinct ${products.id})`,
        })
        .from(products)
        .where(and(...baseWhere, isNull(products.deletedAt)))
        .groupBy(products.status)
        .execute(),
      this.db
        .select({ count: sql<number>`count(distinct ${products.id})` })
        .from(products)
        .where(and(...baseWhere, isNotNull(products.deletedAt)))
        .execute(),
    ]);

    const byStatus: Record<string, number> = {
      archived: Number(archivedCount ?? 0),
    };
    let all = byStatus.archived;

    for (const row of nonArchivedRows) {
      const n = Number(row.count ?? 0);
      byStatus[row.status as string] = n;
      all += n;
    }

    return { all, byStatus };
  }

  // Usage signal for the admin nav's progressive disclosure — "has this
  // merchant ever created a bundle" — not a full listing, just a cheap count.
  /**
   * Whether the company has any product at all.
   *
   * Backs the admin sidebar's hiding of the stock-dependent sections —
   * Collections, Bundles and the Inventory group have no meaning for a
   * services merchant who sells nothing. EXISTS rather than a count:
   * the caller only asks "any?", and this runs on every page load.
   *
   * Products itself is never hidden, so adding the first one is always
   * reachable and makes the rest reappear.
   */
  async hasAnyProduct(companyId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ one: sql<number>`1` })
      .from(products)
      .where(and(eq(products.companyId, companyId), isNull(products.deletedAt)))
      .limit(1)
      .execute();

    return !!row;
  }

  async countBundles(companyId: string): Promise<number> {
    const [{ count }] = await this.db
      .select({ count: sql<number>`count(*)` })
      .from(products)
      .where(
        and(
          eq(products.companyId, companyId),
          eq(products.productType, 'bundle'),
          isNull(products.deletedAt),
        ),
      );

    return Number(count ?? 0);
  }

  async listProductsAdmin(companyId: string, query: ProductQueryInput) {
    const {
      search,
      status,
      storeId,
      productType,
      categoryId,
      sort,
      limit = 50,
      offset = 0,
    } = query;

    if (categoryId && !isUUID(categoryId)) {
      throw new BadRequestException('categoryId must be a UUID');
    }

    return this.cache.getOrSetVersioned(
      companyId,
      [
        'catalog',
        'products',
        'admin',
        JSON.stringify({
          storeId: storeId ?? null,
          search: search ?? null,
          status: status ?? null,
          productType: productType ?? null,
          categoryId: categoryId ?? null,
          sort: sort ?? null,
          limit,
          offset,
          locationId: query.locationId ?? null,
        }),
      ],
      async () => {
        // A category filter takes in everything under it: a merchant
        // picking "Bedding" means every bedding product, and many are
        // filed only under a subcategory like "Duvet covers".
        const categoryIds = categoryId
          ? await this.categoryFilterIds(companyId, categoryId)
          : undefined;
        if (categoryIds && !categoryIds.length) {
          return { items: [], total: 0, limit, offset };
        }

        const effectiveStatus = status && status !== 'all' ? status : 'active';

        const whereClauses: any[] = [eq(products.companyId, companyId)];
        // 'all' skips the status column filter entirely (still real
        // rows, just every status), and skips the deletedAt clause below
        // too so archived (soft-deleted) products are included — every
        // other value keeps the exact behavior this had before.
        if (status !== 'all') {
          whereClauses.push(eq(products.status, effectiveStatus));
        }

        if (storeId) whereClauses.push(eq(products.storeId, storeId));
        if (productType)
          whereClauses.push(eq(products.productType, productType));

        if (status === 'archived')
          whereClauses.push(sql`${products.deletedAt} IS NOT NULL`);
        else if (status !== 'all')
          whereClauses.push(sql`${products.deletedAt} IS NULL`);

        if (search) whereClauses.push(ilike(products.name, `%${search}%`));
        if (categoryIds) whereClauses.push(inAnyCategory(categoryIds));

        // count + items are independent — run in parallel. (The
        // variant-count query below depends on items, so it stays after.)
        const [[{ count: basicCount }], items] = await Promise.all([
          this.db
            .select({ count: sql<number>`count(distinct ${products.id})` })
            .from(products)
            .where(and(...whereClauses))
            .execute(),
          // categoryIds in place of categoryId, so the items are filtered
          // exactly as the count above is.
          this.listProducts(companyId, storeId as string, {
            ...query,
            categoryId: undefined,
            categoryIds,
          }),
        ]);

        const total = Number(basicCount) || 0;

        // ✅ add variantCount (1 grouped query)
        const productIds = items.map((p: any) => p.id).filter(Boolean);

        if (productIds.length === 0) {
          return { items, total, limit, offset };
        }

        const variantRows = await this.db
          .select({
            productId: productVariants.productId,
            variantCount: sql<number>`COUNT(*)`,
          })
          .from(productVariants)
          .where(
            and(
              eq(productVariants.companyId, companyId),
              inArray(productVariants.productId, productIds),
              sql`${productVariants.deletedAt} IS NULL`, // remove if you don't soft-delete variants
            ),
          )
          .groupBy(productVariants.productId)
          .execute();

        const variantCountByProductId = new Map<string, number>();
        for (const r of variantRows) {
          variantCountByProductId.set(r.productId, Number(r.variantCount ?? 0));
        }

        const itemsWithVariantCount = items.map((p: any) => ({
          ...p,
          variantCount: variantCountByProductId.get(p.id) ?? 0,
        }));

        return { items: itemsWithVariantCount, total, limit, offset };
      },
    );
  }

  // store front
  async listProducts(
    companyId: string,
    storeId: string,
    query: ProductQueryInput & {
      cursor?: string;
      keyset?: boolean;
      // Set only by storefront/POS callers — admin's product list must
      // stay unfiltered by channel so merchants can see/manage everything
      // they own regardless of where it's currently visible.
      channel?: (typeof salesChannelEnum.enumValues)[number];
      // Set only by the admin list: products in any of these categories,
      // which is how it includes a category's subcategories. categoryId
      // keeps its exact-match behaviour for every other caller.
      categoryIds?: string[];
    },
  ) {
    const {
      search,
      status,
      categoryId,
      productType,
      sort,
      limit = 50,
      offset = 0,
    } = query;
    // keyset mode (external API): seek via (createdAt, id) instead of OFFSET
    const keyset = query.keyset === true || query.cursor != null;
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;

    return this.cache.getOrSetVersioned(
      companyId,
      [
        'catalog',
        'products',
        'v11', // bump when the row shape/formula changes (v11: a shopper's search matches words, synonyms and more than the name)
        JSON.stringify({
          storeId: storeId ?? null,
          search: search ?? null,
          status: status ?? null,
          categoryId: categoryId ?? null,
          productType: productType ?? null,
          sort: sort ?? null,
          limit,
          offset,
          cursor: query.cursor ?? null,
          keyset,
          channel: query.channel ?? null,
          categoryIds: query.categoryIds ?? null,
          locationId: query.locationId ?? null,
        }),
      ],
      async () => {
        const effectiveStatus = status && status !== 'all' ? status : 'active';

        // price_html must reflect this store's own configured currency,
        // not a hardcoded default — a merchant selling in GHS/USD/etc.
        // still needs its cards to show the right symbol.
        const currency = storeId ? await this.getStoreCurrency(storeId) : 'NGN';

        const whereClauses: any[] = [eq(products.companyId, companyId)];
        // See listProductsAdmin's identical comment: 'all' skips both the
        // status filter and the deletedAt clause so archived products are
        // included too, instead of filtering to exactly one status.
        if (status !== 'all') {
          whereClauses.push(eq(products.status, effectiveStatus));
        }

        if (storeId) whereClauses.push(eq(products.storeId, storeId));
        if (productType)
          whereClauses.push(eq(products.productType, productType));

        if (query.channel) {
          whereClauses.push(sql`EXISTS (
            SELECT 1 FROM ${productChannels} pc
            WHERE pc.product_id = ${products.id}
              AND pc.channel = ${query.channel}
          )`);
        }

        if (status === 'archived') {
          whereClauses.push(sql`${products.deletedAt} IS NOT NULL`);
        } else if (status !== 'all') {
          whereClauses.push(sql`${products.deletedAt} IS NULL`);
        }

        // A shopper's search reads words, synonyms and more than the
        // name (shopper-search-sql.ts). Admin and POS keep matching the
        // name as typed, which is what a merchant looking up their own
        // product expects.
        const shopperSearch =
          search && query.channel === 'storefront'
            ? shopperSearchSql({ companyId, storeId, search })
            : null;
        if (shopperSearch) whereClauses.push(shopperSearch.where);
        else if (search) whereClauses.push(ilike(products.name, `%${search}%`));
        if (query.categoryIds?.length) {
          whereClauses.push(inAnyCategory(query.categoryIds));
        }

        if (cursor) {
          whereClauses.push(
            sql`(${products.createdAt}, ${products.id}) < (${cursor.t}::timestamptz, ${cursor.id}::uuid)`,
          );
        }

        // 1) Page products first
        let pageQuery = this.db
          .select({
            id: products.id,
            name: products.name,
            createdAt: products.createdAt,
            status: products.status,
            slug: products.slug,
            imageUrl: productImages.url,
            productType: products.productType,
          })
          .from(products)
          .leftJoin(
            productImages,
            and(
              eq(productImages.companyId, products.companyId),
              eq(productImages.id, products.defaultImageId),
            ),
          );

        if (categoryId) {
          pageQuery = pageQuery
            .innerJoin(
              productCategories,
              and(
                eq(productCategories.companyId, products.companyId),
                eq(productCategories.productId, products.id),
                eq(productCategories.categoryId, categoryId),
              ),
            )
            .innerJoin(
              categories,
              and(
                eq(categories.companyId, products.companyId),
                eq(categories.id, productCategories.categoryId),
              ),
            );
        }

        // Keyset paging seeks on (createdAt DESC, id DESC), so it always
        // uses the default newest-first order; sort only applies to
        // offset-paged (admin/mobile) listings.
        //
        // Stock sorts by available at the online-fulfilment locations (a
        // close enough order for sorting; the badge itself is each variant
        // at the online locations added up, online-stock.ts), as a
        // correlated scalar subquery so the DB sorts the full set — not
        // just the loaded page.
        let orderBy: any[];
        if (shopperSearch && !keyset && !sort) {
          // Best match first; the storefront sends no sort with a search.
          orderBy = [
            ...shopperSearch.orderBy,
            sql`${products.createdAt} DESC`,
            sql`${products.id} DESC`,
          ];
        } else if (keyset || !sort || sort === 'newest') {
          orderBy = [sql`${products.createdAt} DESC`, sql`${products.id} DESC`];
        } else if (sort === 'oldest') {
          orderBy = [sql`${products.createdAt} ASC`, sql`${products.id} ASC`];
        } else if (sort === 'name_asc') {
          orderBy = [sql`${products.name} ASC`, sql`${products.id} ASC`];
        } else if (sort === 'name_desc') {
          orderBy = [sql`${products.name} DESC`, sql`${products.id} DESC`];
        } else {
          const sortLocationIds = await this.stockLocationIds(
            companyId,
            storeId,
            query.locationId,
          );
          const stockExpr = sql`(
            SELECT COALESCE(SUM(${inventoryItems.available}), 0)
            FROM ${productVariants}
            LEFT JOIN ${inventoryItems}
              ON ${inventoryItems.companyId} = ${productVariants.companyId}
             AND ${inventoryItems.productVariantId} = ${productVariants.id}
             ${sortLocationIds.length ? sql`AND ${inArray(inventoryItems.locationId, sortLocationIds)}` : sql``}
            WHERE ${productVariants.companyId} = ${products.companyId}
              AND ${productVariants.productId} = ${products.id}
              AND ${productVariants.deletedAt} IS NULL
              AND ${productVariants.isActive} = true
          )`;
          orderBy =
            sort === 'stock_asc'
              ? [sql`${stockExpr} ASC`, sql`${products.id} ASC`]
              : [sql`${stockExpr} DESC`, sql`${products.id} DESC`];
        }

        const page = await pageQuery
          .where(and(...whereClauses))
          .orderBy(...orderBy)
          // keyset fetches one extra row so the caller can tell whether a
          // next page exists without a COUNT
          .limit(keyset ? limit + 1 : limit)
          .offset(keyset ? 0 : offset)
          .execute();

        if (page.length === 0) return [];

        const productIds = page.map((p) => p.id);

        // Scope stock to the locations online checkout actually fulfils
        // from (see resolveOnlineLocationIds) — otherwise this "stock" badge
        // includes retail/pickup-only inventory customers can't buy online.
        // A location asked for (the app's working location) counts that
        // location's stock instead.
        const onlineLocationIds = await this.stockLocationIds(
          companyId,
          storeId,
          query.locationId,
        );
        // Shoppers (the website, Temi) see what an order can take: each
        // variant at the online locations added up (online-stock.ts). The
        // admin's list keeps the merchant's own count, every location.
        const forShoppers = query.channel === 'storefront';

        // 2) Stock + price aggregates per product (includes sale range).
        // Sellable stock per variant is available minus reserved minus the
        // safety-stock buffer, floored at 0 — same formula the admin
        // inventory page and the cart's hard-check use (see
        // InventoryStockService.getInventoryOverview).
        const stockPriceRows = await this.db
          .select({
            productId: productVariants.productId,
            stock: forShoppers
              ? productOnlineSellable(onlineLocationIds)
              : productAddedUpSellable(onlineLocationIds),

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
              // A soft-deleted variant (deleteVariant sets deletedAt +
              // isActive: false) keeps its inventory_items rows untouched,
              // so without this a deleted variant's leftover stock still
              // counted toward the product's total here — this is the
              // "stock" badge shown on the admin product list, storefront
              // listing cards, and the external API.
              isNull(productVariants.deletedAt),
              eq(productVariants.isActive, true),
            ),
          )
          .groupBy(productVariants.productId)
          .execute();

        const stockPriceByProduct = new Map<
          string,
          {
            stock: number;
            minPrice: number | null;
            maxPrice: number | null;
            minSalePrice: number | null;
            maxSalePrice: number | null;
          }
        >();

        for (const r of stockPriceRows) {
          stockPriceByProduct.set(r.productId, {
            stock: Number(r.stock ?? 0),
            minPrice: r.minPrice == null ? null : Number(r.minPrice),
            maxPrice: r.maxPrice == null ? null : Number(r.maxPrice),
            minSalePrice:
              r.minSalePrice == null ? null : Number(r.minSalePrice),
            maxSalePrice:
              r.maxSalePrice == null ? null : Number(r.maxSalePrice),
          });
        }

        // 3) Ratings aggregates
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
              reviewsPluginOn(),
              inArray(productReviews.productId, productIds),
              eq(productReviews.isApproved, true),
              sql`${productReviews.deletedAt} IS NULL`,
            ),
          )
          .groupBy(productReviews.productId)
          .execute();

        const ratingsByProduct = new Map<
          string,
          { ratingCount: number; averageRating: number }
        >();
        for (const r of ratingRows) {
          if (!r.productId) continue; // service reviews
          ratingsByProduct.set(r.productId, {
            ratingCount: Number(r.ratingCount ?? 0),
            averageRating: Number(r.averageRating ?? 0),
          });
        }

        // 4) Categories
        const catRows = await this.db
          .select({
            productId: productCategories.productId,
            categoryId: categories.id,
            categoryName: categories.name,
          })
          .from(productCategories)
          .innerJoin(
            categories,
            and(
              eq(categories.companyId, productCategories.companyId),
              eq(categories.id, productCategories.categoryId),
            ),
          )
          .where(
            and(
              eq(productCategories.companyId, companyId),
              inArray(productCategories.productId, productIds),
            ),
          )
          .execute();

        const catsByProduct = new Map<string, { id: string; name: string }[]>();
        for (const r of catRows) {
          const list = catsByProduct.get(r.productId) ?? [];
          list.push({ id: r.categoryId, name: r.categoryName });
          catsByProduct.set(r.productId, list);
        }

        // 4.5) Second gallery image per product — the storefront card
        // crossfades to this on hover. Only the default image was ever
        // joined above; every card's hover-swap silently had nothing to
        // swap to because this was never queried at all.
        const secondImageByProduct = new Map<
          string,
          { id: string; url: string; altText: string | null }
        >();

        const galleryRows = await this.db
          .select({
            productId: productImages.productId,
            id: productImages.id,
            url: productImages.url,
            altText: productImages.altText,
            position: productImages.position,
          })
          .from(productImages)
          .where(
            and(
              eq(productImages.companyId, companyId),
              inArray(
                productImages.productId,
                page.map((p) => p.id),
              ),
              isNull(productImages.deletedAt),
              photosOnly(productImages.mimeType),
            ),
          )
          .orderBy(productImages.position)
          .execute();

        for (const row of galleryRows) {
          if (!row.productId) continue;
          // First row we see per product (already ordered by position) that
          // isn't the default image is the hover candidate.
          const p = page.find((pp) => pp.id === row.productId);
          if (p?.imageUrl === row.url) continue;
          if (secondImageByProduct.has(row.productId)) continue;
          secondImageByProduct.set(row.productId, {
            id: row.id,
            url: row.url,
            altText: row.altText,
          });
        }

        // 5) Options + variants — only needed for variable products, but
        // cheap to scope by the page's product ids either way. Storefront
        // cards (colour swatches, hover image-swap) read attributes/
        // variations off each product, same shape as the product-detail
        // and collection-list responses.
        const variableProductIds = page
          .filter((p) => p.productType === 'variable')
          .map((p) => p.id);

        const optionsByProduct = new Map<
          string,
          {
            id: string;
            name: string;
            position: number | null;
            values: { value: string; hex?: string | null }[];
          }[]
        >();

        if (variableProductIds.length) {
          const optionRows = await this.db.query.productOptions.findMany({
            where: (o, { and, eq, inArray }) =>
              and(
                eq(o.companyId, companyId),
                inArray(o.productId, variableProductIds),
              ),
            // The palette colour rides along on a query that already
            // runs once per page — cheap enough that the storefront
            // never needs a denormalised hex copy.
            with: { values: { with: { color: true } } },
          });

          for (const o of optionRows) {
            const list = optionsByProduct.get(o.productId) ?? [];
            list.push({
              id: o.id,
              name: o.name,
              position: o.position,
              values: (o.values ?? []).map((v) => ({
                value: v.value,
                hex: (v as any).color?.hex ?? null,
              })),
            });
            optionsByProduct.set(o.productId, list);
          }
        }

        const variantsByProduct = new Map<
          string,
          (typeof productVariants.$inferSelect & {
            image: typeof productImages.$inferSelect | null;
            stock: number;
          })[]
        >();

        if (variableProductIds.length) {
          const variantRows = await this.db
            .select({
              variant: productVariants,
              image: productImages,
            })
            .from(productVariants)
            .leftJoin(
              productImages,
              and(
                eq(productImages.companyId, productVariants.companyId),
                eq(productImages.id, productVariants.imageId),
              ),
            )
            .where(
              and(
                eq(productVariants.companyId, companyId),
                inArray(productVariants.productId, variableProductIds),
                sql`${productVariants.deletedAt} IS NULL`,
                eq(productVariants.isActive, true),
              ),
            )
            .execute();

          // Per-variant stock — mapVariantToWooLike reads variant.stock to
          // build stock_quantity/stock_status; without this every card
          // variant would show as out of stock regardless of real
          // inventory (only the product-level aggregate was computed
          // above, not broken out per variant).
          const variantIds = variantRows.map((r) => r.variant.id);
          const stockByVariantId = new Map<string, number>();

          if (variantIds.length) {
            const variantStockRows = await this.db
              .select({
                variantId: inventoryItems.productVariantId,
                stock: forShoppers ? ONLINE_SELLABLE : ADDED_UP_SELLABLE,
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

            for (const r of variantStockRows) {
              stockByVariantId.set(r.variantId, Number(r.stock ?? 0));
            }
          }

          for (const r of variantRows) {
            const list = variantsByProduct.get(r.variant.productId) ?? [];
            list.push({
              ...r.variant,
              image: r.image,
              stock: stockByVariantId.get(r.variant.id) ?? 0,
            });
            variantsByProduct.set(r.variant.productId, list);
          }
        }

        // merge + format
        return page.map((p) => {
          const options = optionsByProduct.get(p.id) ?? [];
          const variants = variantsByProduct.get(p.id) ?? [];
          const productForMapping = { options, variants } as any;

          const attributes = mapProductAttributes(productForMapping);
          const variations = variants.map((v) =>
            mapVariantToWooLike(v as any, productForMapping),
          );

          const sp = stockPriceByProduct.get(p.id) ?? {
            stock: 0,
            minPrice: null,
            maxPrice: null,
            minSalePrice: null,
            maxSalePrice: null,
          };

          const regularMin = sp.minPrice;
          const regularMax = sp.maxPrice;
          const saleMin = sp.minSalePrice;
          const saleMax = sp.maxSalePrice;

          // ✅ on sale only if min sale is lower than min regular
          const onSale = sp.minSalePrice != null;

          // ✅ what your frontend should prefer — currency-formatted,
          // same as every other listing endpoint. The old local
          // rangeLabel() built raw "8500 - 35000" strings with no
          // currency symbol at all; buildDiscountAwarePriceHtml is the
          // shared, correctly-formatted implementation used everywhere
          // else (collection hub, single collection, product detail).
          const price_html = buildDiscountAwarePriceHtml(
            regularMin ?? 0,
            regularMax ?? regularMin ?? 0,
            saleMin,
            onSale,
            currency,
          );

          return {
            id: p.id,
            name: p.name,
            createdAt: p.createdAt,
            status: p.status,
            slug: p.slug,
            imageUrl: p.imageUrl ?? null,
            secondImageUrl: secondImageByProduct.get(p.id)?.url ?? null,
            productType: p.productType,

            stock: sp.stock,

            // Woo-like numeric fields (mins)
            regular_price: sp.minPrice != null ? String(sp.minPrice) : null,
            sale_price:
              onSale && sp.minSalePrice != null
                ? String(sp.minSalePrice)
                : null,
            on_sale: onSale,
            price: String(onSale ? sp.minSalePrice : (sp.minPrice ?? 0)),
            price_html,

            // keep these if you still use them elsewhere
            minPrice: regularMin,
            maxPrice: regularMax,
            minSalePrice: saleMin,
            maxSalePrice: saleMax,

            categories: catsByProduct.get(p.id) ?? [],

            ratingCount: ratingsByProduct.get(p.id)?.ratingCount ?? 0,
            averageRating: ratingsByProduct.get(p.id)?.averageRating ?? 0,

            // Colour swatches + hover image-swap on the storefront card
            // read these — only populated for variable products.
            attributes,
            variations,
          };
        });
      },
    );
  }

  async listProductsWithRelations(
    companyId: string,
    opts?: { limit?: number; offset?: number },
  ) {
    const limit = opts?.limit ?? 50;
    const offset = opts?.offset ?? 0;

    const products = await this.db.query.products.findMany({
      where: (fields, { eq }) => eq(fields.companyId, companyId),
      with: {
        variants: { where: isNull(productVariants.deletedAt) },
        options: { with: { values: { with: { color: true } } } },
        // Specs ride along on the relation the storefront already
        // loads: a handful of rows per product, and the blocks they
        // drive are rendered on the same page as the options.
        specs: true,
        images: true,
        productCategories: { with: { category: true } },
        defaultVariant: true,
      },
      limit,
      offset,
      orderBy: (fields, { desc }) => desc(fields.createdAt),
    });

    return products;
  }

  async getProductById(companyId: string, productId: string) {
    return this.findProductByIdOrThrow(companyId, productId);
  }

  async getProductWithRelations(companyId: string, productId: string) {
    const product = await this.db.query.products.findFirst({
      where: (fields, { and, eq }) =>
        and(eq(fields.id, productId), eq(fields.companyId, companyId)),
      with: {
        variants: { where: isNull(productVariants.deletedAt) },
        options: {
          with: {
            values: {
              with: { color: true, images: { with: { image: true } } },
            },
          },
        },
        images: true,
        productCategories: {
          with: { category: true },
        },
        defaultVariant: true,
      },
    });

    if (!product) {
      throw new NotFoundException(`Product not found for company ${companyId}`);
    }
    return product;
  }

  /** Currency to format price_html with for a given store — falls back to
   * NGN if the store row can't be found (matches every other default in
   * this service). */
  async getStoreCurrency(storeId: string): Promise<string> {
    const store = await this.db.query.stores.findFirst({
      where: eq(stores.id, storeId),
      columns: { defaultCurrency: true },
    });
    return store?.defaultCurrency ?? 'NGN';
  }

  // ✅ Full getProductWithRelationsBySlug with variant stock injected
  // Required imports at top of file:
  // import { inArray } from 'drizzle-orm';
  // import { inventoryItems, productReviews } from 'src/infrastructure/drizzle/schema';

  /** This shop's product: another shop in the account can have the same slug. */
  async getProductWithRelationsBySlug(
    companyId: string,
    storeId: string,
    slug: string,
  ) {
    const product = await this.db.query.products.findFirst({
      where: (fields, { and, eq, isNull, sql: sqlOp }) =>
        and(
          eq(fields.slug, slug),
          eq(fields.companyId, companyId),
          eq(fields.storeId, storeId),
          eq(fields.status, 'active'),
          isNull(fields.deletedAt),
          sqlOp`EXISTS (
            SELECT 1 FROM ${productChannels} pc
            WHERE pc.product_id = ${fields.id}
              AND pc.channel = 'storefront'
          )`,
        ),
      with: {
        defaultImage: true,
        variants: {
          where: (fields, { and, eq, isNull: isNullOp }) =>
            and(isNullOp(fields.deletedAt), eq(fields.isActive, true)),
          with: { image: true },
        },
        // Colour-tagged galleries ride along with the option values,
        // for the same reason specs do below: one small join on the
        // page that actually renders them, and shipping the URLs
        // inline means selecting a colour swaps the gallery with no
        // round-trip. Deliberately NOT added to the list queries — a
        // product card shows one image and would pay the join for
        // nothing.
        options: {
          with: {
            values: {
              with: { color: true, images: { with: { image: true } } },
            },
          },
        },
        // Specs ride along on the relation the storefront already
        // loads: a handful of rows per product, and the blocks they
        // drive are rendered on the same page as the options.
        specs: true,
        images: true,
        productCategories: { with: { category: true } },
        defaultVariant: true,
      },
    });

    if (!product) {
      throw new NotFoundException(
        `Active product with slug "${slug}" not found`,
      );
    }

    // ✅ Reorder categories so parent is always first (then child), when possible
    const pcs = product.productCategories ?? [];
    const cats = pcs.map((pc) => pc.category).filter(Boolean) as Array<{
      id: string;
      parentId: string | null;
    }>;

    if (cats.length > 1) {
      const catById = new Map(cats.map((c) => [c.id, c]));
      const childWithParent = cats.find(
        (c) => c.parentId && catById.has(c.parentId),
      );

      if (childWithParent?.parentId) {
        const parentId = childWithParent.parentId;
        const childId = childWithParent.id;

        const pcByCatId = new Map(
          pcs.filter((pc) => pc.category).map((pc) => [pc.category!.id, pc]),
        );

        const parentPc = pcByCatId.get(parentId);
        const childPc = pcByCatId.get(childId);

        const rest = pcs.filter(
          (pc) => pc.category?.id !== parentId && pc.category?.id !== childId,
        );

        const reordered: typeof pcs = [];
        if (parentPc) reordered.push(parentPc);
        if (childPc) reordered.push(childPc);
        reordered.push(...rest);

        (product as any).productCategories = reordered;
      }
    }

    // ✅ Variant stock (SELLABLE stock only) — scoped to the locations online
    // checkout actually fulfils from, so this number never overstates what a
    // storefront customer can really buy (see resolveOnlineLocationIds).
    const variantIds = (product.variants ?? [])
      .map((v) => v.id)
      .filter(Boolean);

    const stockByVariantId = new Map<string, number>();

    if (variantIds.length) {
      const onlineLocationIds = await this.resolveOnlineLocationIds(
        companyId,
        (product as any).storeId,
      );

      const stockRows = await this.db
        .select({
          variantId: inventoryItems.productVariantId,
          stock: ONLINE_SELLABLE,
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

      for (const r of stockRows) {
        stockByVariantId.set(r.variantId, Number(r.stock ?? 0));
      }
    }

    // attach stock to variants for mapper/FE
    (product as any).variants = (product.variants ?? []).map((v: any) => ({
      ...v,
      stock: stockByVariantId.get(v.id) ?? 0,
    }));

    // ✅ Bundles don't carry their own inventory — their "stock" is derived
    // live from component availability, and the storefront should also see
    // every component's image so shoppers know what's inside.
    let bundleComponents: {
      productId: string;
      name: string;
      slug: string;
      quantity: number;
      image: { id: string; src: string; alt: string | null } | null;
    }[] = [];

    if (product.productType === 'bundle') {
      const available =
        await this.bundleAvailabilityService.getAvailabilityForOne(
          companyId,
          product.id,
        );

      // The bundle's own variant carries no real inventory row, so the
      // mapper's normal stock logic (which reads variant.stock) would
      // otherwise always see 0. Overriding it here lets every downstream
      // consumer (mapper, cart, etc.) treat a bundle like any other
      // single-variant product without a separate code path.
      (product as any).variants = (product.variants ?? []).map((v: any) => ({
        ...v,
        stock: available,
      }));

      const componentRows = await this.db
        .select({
          quantity: bundleComponentsTable.quantity,
          sortOrder: bundleComponentsTable.sortOrder,
          productId: products.id,
          productName: products.name,
          productSlug: products.slug,
          variantImageId: sql<string | null>`null`,
          productDefaultImageId: products.defaultImageId,
        })
        .from(bundleComponentsTable)
        .innerJoin(
          products,
          eq(products.id, bundleComponentsTable.componentProductId),
        )
        .where(
          and(
            eq(bundleComponentsTable.companyId, companyId),
            eq(bundleComponentsTable.bundleProductId, product.id),
          ),
        )
        .orderBy(bundleComponentsTable.sortOrder)
        .execute();

      const imageIds = Array.from(
        new Set(
          componentRows
            .map((c) => c.variantImageId ?? c.productDefaultImageId)
            .filter((id): id is string => Boolean(id)),
        ),
      );

      const imageById = new Map<string, (typeof product.images)[number]>();
      if (imageIds.length) {
        const imageRows = await this.db
          .select()
          .from(productImages)
          .where(inArray(productImages.id, imageIds))
          .execute();
        for (const img of imageRows) imageById.set(img.id, img as any);
      }

      bundleComponents = componentRows.map((c) => {
        const imgId = c.variantImageId ?? c.productDefaultImageId;
        const img = imgId ? imageById.get(imgId) : null;
        return {
          productId: c.productId,
          name: c.productName,
          slug: c.productSlug,
          quantity: c.quantity,
          image: img
            ? { id: img.id, src: img.url ?? '', alt: img.altText ?? null }
            : null,
        };
      });
    }

    // ✅ Correct + fast ratings (no join multiplication)
    const [r] = await this.db
      .select({
        ratingCount: sql<number>`COUNT(*)`,
        averageRating: sql<number>`
        COALESCE(ROUND(AVG(${productReviews.rating})::numeric, 2), 0)
      `,
      })
      .from(productReviews)
      .where(
        and(
          eq(productReviews.companyId, companyId),
          reviewsPluginOn(),
          eq(productReviews.productId, product.id),
          eq(productReviews.isApproved, true),
          sql`${productReviews.deletedAt} IS NULL`,
        ),
      )
      .execute();

    return {
      ...product,
      rating_count: Number(r?.ratingCount ?? 0),
      average_rating: Number(r?.averageRating ?? 0),
      // "Bought by 120+ customers" (Bought by plugin), or null.
      bought_by: await this.boughtBy.forProduct(
        companyId,
        product.id,
        product.storeId,
      ),
      bundleComponents,
    };
  }

  async getProductForEdit(companyId: string, productId: string) {
    return this.cache.getOrSetVersioned(
      companyId,
      ['catalog', 'product', productId, 'edit', 'v4'],
      async () => {
        // 1) product base fields (+ defaultImageId so we can compute defaultImageIndex)
        const product = await this.db
          .select({
            id: products.id,
            name: products.name,
            slug: products.slug,
            description: products.description,
            status: products.status,
            productType: products.productType,
            seoTitle: products.seoTitle,
            seoDescription: products.seoDescription,
            metadata: products.metadata,
            createdAt: products.createdAt,
            updatedAt: products.updatedAt,
            moq: products.moq,
            defaultImageId: products.defaultImageId,
          })
          .from(products)
          .where(
            and(eq(products.companyId, companyId), eq(products.id, productId)),
          )
          .limit(1)
          .then((rows) => rows[0]);

        if (!product) {
          throw new NotFoundException(
            `Product not found for company ${companyId}`,
          );
        }

        // 1b) all product images (ordered)
        const images = await this.db
          .select({
            id: productImages.id,
            url: productImages.url,
            altText: productImages.altText,
            position: productImages.position,
            fileName: productImages.fileName,
            mimeType: productImages.mimeType,
            size: productImages.size,
            width: productImages.width,
            height: productImages.height,
          })
          .from(productImages)
          .where(
            and(
              eq(productImages.companyId, companyId),
              eq(productImages.productId, productId),
              // Soft-deleted rows must never surface — updates replace the
              // image set by soft-deleting old rows, so including them shows
              // phantom duplicates in the edit form.
              isNull(productImages.deletedAt),
            ),
          )
          .orderBy(productImages.position)
          .execute();

        // compute default image index (fallback -> 0)
        const foundDefaultIndex = images.findIndex(
          (img) => img.id === product.defaultImageId,
        );
        const defaultImageIndex =
          foundDefaultIndex >= 0 ? foundDefaultIndex : 0;

        // 2) categories -> categoryIds
        const cats = await this.db
          .select({ categoryId: productCategories.categoryId })
          .from(productCategories)
          .where(
            and(
              eq(productCategories.companyId, companyId),
              eq(productCategories.productId, productId),
            ),
          )
          .execute();

        const categoryIds = cats.map((c) => c.categoryId);

        // 2b) channels
        const channelRows = await this.db
          .select({ channel: productChannels.channel })
          .from(productChannels)
          .where(
            and(
              eq(productChannels.companyId, companyId),
              eq(productChannels.productId, productId),
            ),
          )
          .execute();

        const channels = channelRows.map((c) => c.channel);

        // 3) links -> group into related/upsell/cross_sell
        const linksRows = await this.db
          .select({
            linkedProductId: productLinks.linkedProductId,
            linkType: productLinks.linkType,
            position: productLinks.position,
          })
          .from(productLinks)
          .where(
            and(
              eq(productLinks.companyId, companyId),
              eq(productLinks.productId, productId),
            ),
          )
          .execute();

        // stable order
        linksRows.sort((a, b) => (a.position ?? 0) - (b.position ?? 0));

        const links: Partial<Record<ProductLinkType, string[]>> = {
          related: [],
          upsell: [],
          cross_sell: [],
        };

        for (const r of linksRows) {
          const t = r.linkType as ProductLinkType;
          if (t === 'related') links.related!.push(r.linkedProductId);
          else if (t === 'upsell') links.upsell!.push(r.linkedProductId);
          else if (t === 'cross_sell')
            links.cross_sell!.push(r.linkedProductId);
        }

        // ✅ fetch default variant for simple products
        const [defaultVariant] = await this.db
          .select({
            id: productVariants.id,
            sku: productVariants.sku,
            barcode: productVariants.barcode,
            regularPrice: productVariants.regularPrice,
            stockQuantity: inventoryItems.available,
            lowStockThreshold: inventoryItems.safetyStock,
            salePrice: productVariants.salePrice,
            weight: productVariants.weight,
            length: productVariants.length,
            width: productVariants.width,
            height: productVariants.height,
            dimensionUnit: productVariants.dimensionUnit,
          })
          .from(productVariants)
          .leftJoin(
            inventoryItems,
            eq(inventoryItems.productVariantId, productVariants.id),
          )
          .where(
            and(
              eq(productVariants.companyId, companyId),
              eq(productVariants.productId, productId),
              isNull(productVariants.title),
            ),
          )
          .limit(1)
          .execute();

        // ✅ bundle items (whole products — the shopper picks their
        // variants; see BundleComponentsService for the full detail)
        let bundleComponentRows: {
          componentProductId: string;
          quantity: number;
          sortOrder: number;
          productName: string;
        }[] = [];

        if (product.productType === 'bundle') {
          bundleComponentRows = await this.db
            .select({
              componentProductId: bundleComponentsTable.componentProductId,
              quantity: bundleComponentsTable.quantity,
              sortOrder: bundleComponentsTable.sortOrder,
              productName: products.name,
            })
            .from(bundleComponentsTable)
            .innerJoin(
              products,
              eq(products.id, bundleComponentsTable.componentProductId),
            )
            .where(
              and(
                eq(bundleComponentsTable.companyId, companyId),
                eq(bundleComponentsTable.bundleProductId, productId),
              ),
            )
            .orderBy(bundleComponentsTable.sortOrder)
            .execute();
        }

        return {
          id: product.id,
          name: product.name,
          slug: product.slug,
          description: product.description ?? null,
          status: product.status,
          productType: product.productType,
          moq: product.moq,
          bundleItems: bundleComponentRows,
          // The type tells the form the video from the photos; the name
          // and size label it.
          images: images.map((img) => ({
            id: img.id,
            url: img.url,
            mimeType: img.mimeType,
            fileName: img.fileName,
            size: img.size,
          })),
          defaultImageIndex,
          seoTitle: product.seoTitle ?? null,
          seoDescription: product.seoDescription ?? null,
          metadata: (product.metadata ?? {}) as Record<string, any>,
          categoryIds,
          channels,
          links,
          createdAt: product.createdAt,
          updatedAt: product.updatedAt,

          // Simple product fields (from default variant)
          sku: defaultVariant?.sku ?? null,
          barcode: defaultVariant?.barcode ?? null,
          regularPrice: defaultVariant?.regularPrice ?? null,
          salePrice: defaultVariant?.salePrice ?? null,
          stockQuantity: defaultVariant?.stockQuantity ?? null,
          lowStockThreshold: defaultVariant?.lowStockThreshold ?? null,
          weight: defaultVariant?.weight ?? null,
          length: defaultVariant?.length ?? null,
          width: defaultVariant?.width ?? null,
          height: defaultVariant?.height ?? null,
          dimensionUnit:
            defaultVariant?.dimensionUnit ?? DEFAULT_DIMENSION_UNIT,
        };
      },
    );
  }

  // ----------------- Update -----------------

  // ✅ UPDATED updateProduct() for client-side S3 uploads (receive keys/urls, no base64)
  // - expects dto.images?: { key: string; url?: string; fileName?; mimeType?; altText?; position? }[]
  // - enforces productType image limits (variable => 1, simple => 9)
  // - replaces images ONLY when dto.images is provided (same behavior as before)
  // - validates object exists in S3 (HEAD)
  // - optional: move tmp -> final folder (copy+delete) using aws.moveObject
  // - soft-deletes old rows and best-effort deletes old S3 objects (using extractKeyFromUrl)

  async updateProduct(
    companyId: string,
    productId: string,
    dto: UpdateProductInput,
    user?: User,
    ip?: string,
  ) {
    const existing = await this.findProductByIdOrThrow(companyId, productId);

    // -----------------------
    // Slug logic (unchanged)
    // -----------------------
    let slug = existing.slug;
    if (dto.slug) {
      const candidate = slugify(dto.slug);
      if (candidate !== existing.slug) {
        slug = await this.generateUniqueSlug(companyId, candidate, productId);
      }
    }

    const updated = await this.db.transaction(async (tx) => {
      // Decide next product type
      const nextProductType = dto.productType ?? existing.productType;

      // -----------------------
      // 1) Update product fields
      // -----------------------
      const [p] = await tx
        .update(products)
        .set({
          name: dto.name ?? existing.name,
          description: dto.description ?? existing.description,
          slug,
          status: dto.status ?? existing.status,
          isGiftCard: dto.isGiftCard ?? existing.isGiftCard,
          productType: nextProductType,
          seoTitle: dto.seoTitle ?? existing.seoTitle,
          seoDescription: dto.seoDescription ?? existing.seoDescription,
          moq: dto.moq ?? existing.moq,
          metadata: dto.metadata ?? existing.metadata,
          updatedAt: new Date(),
        })
        .where(
          and(eq(products.companyId, companyId), eq(products.id, productId)),
        )
        .returning()
        .execute();

      if (!p) throw new NotFoundException('Product not found');

      // ---------------------------------------------------------------------
      // 1a) Channels replace — ONLY if dto.channels is provided, same
      // "leave alone unless explicitly sent" pattern as images below.
      // ---------------------------------------------------------------------
      if (dto.channels) {
        await tx
          .delete(productChannels)
          .where(eq(productChannels.productId, productId));

        if (dto.channels.length > 0) {
          await tx.insert(productChannels).values(
            dto.channels.map((channel) => ({
              companyId,
              productId,
              channel,
            })),
          );
        }
      }

      // ---------------------------------------------------------------------
      // 1b) Images replace (max based on productType) — ONLY if dto.images is provided
      // ---------------------------------------------------------------------
      if (dto.images) {
        // Same headroom as createProduct — one photo per colour/variant.
        const maxImages = maxProductPhotos(nextProductType);

        const incoming = Array.isArray(dto.images) ? dto.images : [];

        // Load current (non-deleted) images
        const currentImages = await tx
          .select({
            id: productImages.id,
            url: productImages.url,
            position: productImages.position,
            mimeType: productImages.mimeType,
          })
          .from(productImages)
          .where(
            and(
              eq(productImages.companyId, companyId),
              eq(productImages.productId, productId),
              isNull(productImages.deletedAt),
            ),
          )
          .orderBy(productImages.position)
          .execute();

        const inserted: Array<{
          id: string;
          url: string;
          position: number;
          isVideo: boolean;
        }> = [];
        // Keys re-submitted in this update (e.g. kept existing images) must
        // survive the cleanup below — only truly dropped objects get deleted.
        const insertedKeys = new Set<string>();
        // Existing rows matched by URL are kept in place (same id) instead
        // of being deleted and recreated — otherwise every save reissues
        // new ids for unchanged photos and orphans anything pointing at the
        // old row (variant.imageId, defaultImageId), making images that
        // were already assigned to variants appear to "disappear".
        const matchedExistingIds = new Set<string>();
        const currentByUrl = new Map(currentImages.map((r) => [r.url, r]));

        // A kept image is a video if its saved row is, whatever the client
        // re-sends; a new upload by the type it was uploaded as.
        const media = incoming.map((img) => {
          const saved = img?.url ? currentByUrl.get(img.url) : undefined;
          return {
            isVideo: isVideoMime(saved ? saved.mimeType : img?.mimeType),
            position: img?.position,
          };
        });

        // ✅ match createProduct behavior: throw instead of silently truncating
        // (the one video doesn't count towards the photos)
        if (media.filter((m) => !m.isVideo).length > maxImages) {
          throw new BadRequestException(
            `Too many images. Max is ${maxImages}.`,
          );
        }

        const positions = galleryPositions(media);

        for (let i = 0; i < incoming.length; i++) {
          const img = incoming[i];

          if (!img?.key && !img?.url) {
            throw new BadRequestException('Image must include key or url');
          }

          const position = positions[i];

          const existing = img.url ? currentByUrl.get(img.url) : undefined;

          if (existing && !matchedExistingIds.has(existing.id)) {
            matchedExistingIds.add(existing.id);

            if (existing.position !== position) {
              await tx
                .update(productImages)
                .set({ position, updatedAt: new Date() })
                .where(eq(productImages.id, existing.id))
                .execute();
            }

            const existingKey = this.aws.extractKeyFromUrl(existing.url);
            if (existingKey) insertedKeys.add(existingKey);

            inserted.push({
              id: existing.id,
              url: existing.url,
              position,
              isVideo: media[i].isVideo,
            });
            continue;
          }

          const key =
            img.key ?? (img.url ? this.aws.extractKeyFromUrl(img.url) : null);

          if (!key) throw new BadRequestException('Invalid image url/key');

          const prefix = `companies/${companyId}/products/`;
          if (!key.startsWith(prefix) || key.includes('..')) {
            throw new BadRequestException('Invalid image key');
          }

          try {
            await this.aws.assertObjectExists(key);
          } catch {
            throw new BadRequestException(
              'Uploaded image not found in storage',
            );
          }

          let size: number | null = null;
          if (media[i].isVideo) {
            assertVideoMimeAllowed(img.mimeType);
            size = await assertVideoObjectWithinLimit(this.aws, key);
          }

          const isTmp = key.includes('/tmp/');
          const safeProvidedName = this.sanitizeFileName(img.fileName);

          const inferredExt = mediaExtension(img.mimeType);

          const finalFileName =
            safeProvidedName && safeProvidedName.includes('.')
              ? safeProvidedName
              : safeProvidedName
                ? `${safeProvidedName}${inferredExt}`
                : `product-${productId}-${position}-${Date.now()}${inferredExt}`;

          const finalKey = isTmp
            ? `companies/${companyId}/products/${productId}/${finalFileName}`
            : key;

          const moved = isTmp
            ? await this.aws.moveObject({ fromKey: key, toKey: finalKey })
            : { key: finalKey, url: this.aws.publicUrlForKey(finalKey) };

          const mimeType =
            (img.mimeType ?? 'image/jpeg').trim() || 'image/jpeg';

          const [row] = await tx
            .insert(productImages)
            .values({
              companyId,
              productId,
              variantId: null,
              url: moved.url,
              altText: img.altText ?? `${p.name} product image`,
              fileName: img.fileName ?? finalFileName ?? null,
              mimeType,
              size,
              width: null,
              height: null,
              position,
            })
            .returning()
            .execute();

          inserted.push({
            id: row.id,
            url: row.url,
            position,
            isVideo: media[i].isVideo,
          });
          insertedKeys.add(finalKey);
        }

        const safeDefaultIndex = dto.defaultImageIndex ?? 0;

        const chosen = pickDefaultPhoto(inserted, safeDefaultIndex);

        await tx
          .update(products)
          .set({
            defaultImageId: chosen ? chosen.id : null,
            updatedAt: new Date(),
          })
          .where(
            and(eq(products.companyId, companyId), eq(products.id, productId)),
          )
          .execute();

        // Soft-delete old image rows that were dropped from the submitted
        // set — rows matched by URL above are kept (same id), so anything
        // pointing at them (variant.imageId, defaultImageId) stays valid.
        const droppedImageIds = currentImages
          .map((r) => r.id)
          .filter((id) => !matchedExistingIds.has(id));

        if (droppedImageIds.length) {
          await tx
            .update(productImages)
            .set({ deletedAt: new Date() })
            .where(inArray(productImages.id, droppedImageIds))
            .execute();

          // This is a soft-delete, so the productImages row still exists
          // and the imageId FK's ON DELETE SET NULL never fires — any
          // variant still pointing at a dropped photo must be cleared
          // explicitly, or it keeps referencing a now-invisible image.
          await tx
            .update(productVariants)
            .set({ imageId: null, updatedAt: new Date() })
            .where(
              and(
                eq(productVariants.companyId, companyId),
                eq(productVariants.productId, productId),
                inArray(productVariants.imageId, droppedImageIds),
              ),
            )
            .execute();

          // Best-effort S3 cleanup for the objects actually dropped.
          for (const old of currentImages) {
            if (matchedExistingIds.has(old.id)) continue;
            const oldKey = this.aws.extractKeyFromUrl(old.url);
            if (!oldKey || insertedKeys.has(oldKey)) continue;
            try {
              await this.aws.deleteFromS3(oldKey);
            } catch {
              // ignore
            }
          }
        }

        // ✅ If simple: keep default variant image in sync (optional but recommended)
        if (nextProductType === 'simple') {
          const defaultVariant = await tx
            .select({ id: productVariants.id })
            .from(productVariants)
            .where(
              and(
                eq(productVariants.companyId, companyId),
                eq(productVariants.productId, productId),
                isNull(productVariants.title),
              ),
            )
            .limit(1)
            .execute()
            .then((r) => r[0]);

          if (defaultVariant) {
            await tx
              .update(productVariants)
              .set({ imageId: chosen?.id ?? null, updatedAt: new Date() })
              .where(
                and(
                  eq(productVariants.companyId, companyId),
                  eq(productVariants.id, defaultVariant.id),
                ),
              )
              .execute();
          }
        }
      }

      // ---------------------------------------------------------------------
      // 1c) Change default image among existing images (no new upload needed)
      // ---------------------------------------------------------------------
      if (dto.defaultImageIndex !== undefined && !dto.images) {
        const existingImages = await tx
          .select({
            id: productImages.id,
            position: productImages.position,
            mimeType: productImages.mimeType,
          })
          .from(productImages)
          .where(
            and(
              eq(productImages.companyId, companyId),
              eq(productImages.productId, productId),
              isNull(productImages.deletedAt),
            ),
          )
          .orderBy(productImages.position)
          .execute();

        const chosen = pickDefaultPhoto(
          existingImages.map((img) => ({
            ...img,
            isVideo: isVideoMime(img.mimeType),
          })),
          dto.defaultImageIndex,
        );

        if (chosen) {
          await tx
            .update(products)
            .set({ defaultImageId: chosen.id, updatedAt: new Date() })
            .where(
              and(
                eq(products.companyId, companyId),
                eq(products.id, productId),
              ),
            )
            .execute();
        }
      }

      // ---------------------------------------------------------------------
      // 2) replace categories if provided
      // ---------------------------------------------------------------------
      if (dto.categoryIds) {
        const uniqueCategoryIds = Array.from(new Set(dto.categoryIds ?? []));

        await this.categoryService.assertCategoriesBelongToCompany(
          companyId,
          uniqueCategoryIds,
        );

        await tx
          .delete(productCategories)
          .where(
            and(
              eq(productCategories.companyId, companyId),
              eq(productCategories.productId, productId),
            ),
          )
          .execute();

        if (uniqueCategoryIds.length) {
          await tx
            .insert(productCategories)
            .values(
              uniqueCategoryIds.map((categoryId) => ({
                companyId,
                productId,
                categoryId,
              })),
            )
            .execute();
        }
      }

      // ---------------------------------------------------------------------
      // 3) replace links if provided
      // ---------------------------------------------------------------------
      if (dto.links) {
        const linksByType = dto.links ?? {};

        const allLinkedIds: string[] = [];
        for (const ids of Object.values(linksByType)) {
          if (Array.isArray(ids)) allLinkedIds.push(...ids);
        }

        const uniqueAllLinkedIds = Array.from(
          new Set(allLinkedIds.filter((id) => id && id !== productId)),
        );

        if (uniqueAllLinkedIds.length) {
          await this.linkedProductsService.assertProductsBelongToCompany(
            companyId,
            uniqueAllLinkedIds,
          );
        }

        await tx
          .delete(productLinks)
          .where(
            and(
              eq(productLinks.companyId, companyId),
              eq(productLinks.productId, productId),
            ),
          )
          .execute();

        const rowsToInsert: (typeof productLinks.$inferInsert)[] = [];

        for (const [linkType, ids] of Object.entries(linksByType) as Array<
          [ProductLinkType, string[]]
        >) {
          if (!ids?.length) continue;

          const cleaned = Array.from(
            new Set(ids.filter((id) => id && id !== productId)),
          );

          cleaned.forEach((linkedProductId, index) => {
            rowsToInsert.push({
              companyId,
              productId,
              linkedProductId,
              linkType,
              position: index + 1,
            });
          });
        }

        if (rowsToInsert.length) {
          await tx.insert(productLinks).values(rowsToInsert).execute();
        }
      }

      // ---------------------------------------------------------------------
      // 4) ✅ SIMPLE product: upsert Default variant (no duplicate creation)
      // ---------------------------------------------------------------------
      if (nextProductType === 'simple') {
        // find existing default variant
        const defaultVariant = await tx
          .select({
            id: productVariants.id,
            sku: productVariants.sku,
          })
          .from(productVariants)
          .where(
            and(
              eq(productVariants.companyId, companyId),
              eq(productVariants.productId, productId),
              isNull(productVariants.title),
            ),
          )
          .limit(1)
          .execute()
          .then((r) => r[0]);

        // SKU uniqueness if sku provided & changed
        const incomingSku = dto.sku?.trim() ? dto.sku.trim() : undefined;
        if (incomingSku) {
          const currentSku = defaultVariant?.sku ?? null;
          if (!currentSku || currentSku !== incomingSku) {
            await this.ensureSkuUnique(companyId, incomingSku);
          }
        }

        // variant metadata (keep separate from product metadata)
        const variantMetadataPatch: Record<string, any> = {};
        if (dto.lowStockThreshold !== undefined) {
          variantMetadataPatch.low_stock_threshold = dto.lowStockThreshold;
        }

        // Get product default image for variant image sync
        const productRow = await tx
          .select({ defaultImageId: products.defaultImageId })
          .from(products)
          .where(
            and(eq(products.companyId, companyId), eq(products.id, productId)),
          )
          .limit(1)
          .execute()
          .then((r) => r[0]);

        let variantId: string;

        if (defaultVariant) {
          // update existing default variant
          const updates: Partial<typeof productVariants.$inferInsert> = {
            updatedAt: new Date(),
          };

          // Only update fields if provided (so partial update doesn't wipe)
          if (dto.sku !== undefined) updates.sku = incomingSku ?? null;
          if (dto.barcode !== undefined)
            updates.barcode = dto.barcode?.trim() ? dto.barcode.trim() : null;

          // Only update regularPrice if provided (allows null to clear)
          if (dto.regularPrice !== undefined) {
            const v =
              dto.regularPrice === null
                ? undefined
                : String(dto.regularPrice).trim();
            if (v) updates.regularPrice = v; // only update if non-empty
          }

          // Only update salePrice if provided (allows null to clear)
          if (dto.salePrice !== undefined) {
            const v =
              dto.salePrice === null ? undefined : String(dto.salePrice).trim();

            if (v) {
              updates.salePrice = v; // update
            }
          }

          // Cost is clearable, unlike salePrice above: an empty value
          // sets null rather than being skipped. A merchant who typed the
          // wrong cost must be able to remove it, and null is meaningful
          // here — margin reporting excludes those lines instead of
          // treating the goods as free.
          if (dto.costPrice !== undefined) {
            const v =
              dto.costPrice === null ? '' : String(dto.costPrice).trim();
            updates.costPrice = v ? v : null;
          }

          if (dto.weight !== undefined)
            updates.weight = dto.weight?.trim() ? dto.weight.trim() : null;
          if (dto.length !== undefined)
            updates.length = dto.length?.trim() ? dto.length.trim() : null;
          if (dto.width !== undefined)
            updates.width = dto.width?.trim() ? dto.width.trim() : null;
          if (dto.height !== undefined)
            updates.height = dto.height?.trim() ? dto.height.trim() : null;
          if (dto.dimensionUnit !== undefined)
            updates.dimensionUnit = dto.dimensionUnit;

          // If you want to keep variant image aligned with product default image:
          if (productRow) updates.imageId = productRow.defaultImageId ?? null;

          // Merge metadata if needed
          if (dto.lowStockThreshold !== undefined) {
            // pull existing metadata to merge
            const current = await tx
              .select({ metadata: productVariants.metadata })
              .from(productVariants)
              .where(
                and(
                  eq(productVariants.companyId, companyId),
                  eq(productVariants.id, defaultVariant.id),
                ),
              )
              .limit(1)
              .execute()
              .then((r) => r[0]);

            updates.metadata = {
              ...(current?.metadata ?? {}),
              ...variantMetadataPatch,
            };
          }

          await tx
            .update(productVariants)
            .set(updates)
            .where(
              and(
                eq(productVariants.companyId, companyId),
                eq(productVariants.id, defaultVariant.id),
              ),
            )
            .execute();

          variantId = defaultVariant.id;
        } else {
          // create default variant only if missing
          const [variant] = await tx
            .insert(productVariants)
            .values({
              companyId,
              productId,
              storeId: p.storeId,
              imageId: productRow?.defaultImageId ?? null,
              title: null,
              sku: incomingSku ?? null,
              barcode: dto.barcode?.trim() ? dto.barcode.trim() : null,
              option1: null,
              option2: null,
              option3: null,
              isActive: true,
              regularPrice: dto.regularPrice ?? '0',
              salePrice: dto.salePrice?.trim() ? dto.salePrice.trim() : null,
              currency: 'NGN',
              weight: dto.weight?.trim() ? dto.weight.trim() : null,
              length: dto.length?.trim() ? dto.length.trim() : null,
              width: dto.width?.trim() ? dto.width.trim() : null,
              height: dto.height?.trim() ? dto.height.trim() : null,
              dimensionUnit: dto.dimensionUnit ?? DEFAULT_DIMENSION_UNIT,
              metadata: variantMetadataPatch,
            })
            .returning()
            .execute();

          variantId = variant.id;

          await trackVariantsAtLocations(tx, {
            companyId,
            storeId: p.storeId,
            variantIds: [variant.id],
          });
        }

        // Inventory: only update when caller sends values
        const shouldUpdateInventory =
          dto.stockQuantity !== undefined ||
          dto.lowStockThreshold !== undefined;

        if (shouldUpdateInventory) {
          const stockQty =
            dto.stockQuantity !== undefined &&
            String(dto.stockQuantity).trim() !== ''
              ? Number(dto.stockQuantity)
              : 0;

          const safetyStock =
            dto.lowStockThreshold !== undefined &&
            String(dto.lowStockThreshold).trim() !== ''
              ? Number(dto.lowStockThreshold)
              : 0;

          await this.inventoryService.setInventoryLevel(
            companyId,
            variantId,
            stockQty,
            safetyStock,
            user,
            ip,
            { tx, skipCacheBump: true, skipAudit: true },
          );
        }
      }

      return p;
    });

    // ---------------------------------------------------------------------
    // After TX: sales category sync (optional but matches createProduct)
    // ---------------------------------------------------------------------
    const finalProductType = dto.productType ?? existing.productType;

    // if salePrice was provided in this update, use it to decide.
    // otherwise, you might need to read the variant price to know whether it is now on sale.
    const shouldSyncSalesCategory =
      finalProductType === 'simple' &&
      dto.salePrice !== undefined &&
      dto.salePrice != null &&
      String(dto.salePrice).trim() !== '';

    if (shouldSyncSalesCategory) {
      await this.categoryService.syncSalesCategoryForProduct({
        companyId,
        storeId: updated.storeId,
        productId: updated.id,
      });
    }

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'product',
        entityId: updated.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Updated product',
        changes: {
          companyId,
          productId: updated.id,
          before: {
            name: existing.name,
            description: existing.description,
            slug: existing.slug,
            status: existing.status,
            isGiftCard: existing.isGiftCard,
            productType: existing.productType,
            seoTitle: existing.seoTitle,
            seoDescription: existing.seoDescription,
            metadata: existing.metadata,
            defaultImageId: existing.defaultImageId,
          },
          after: {
            name: updated.name,
            description: updated.description,
            slug: updated.slug,
            status: updated.status,
            isGiftCard: updated.isGiftCard,
            productType: updated.productType,
            seoTitle: updated.seoTitle,
            seoDescription: updated.seoDescription,
            metadata: updated.metadata,
          },
          categoryIds: dto.categoryIds,
          links: dto.links,
          imagesCount: dto.images?.length,
          defaultImageIndex: dto.defaultImageIndex,
          // helpful audit fields for simple
          ...(finalProductType === 'simple'
            ? {
                sku: dto.sku ?? undefined,
                regularPrice: dto.regularPrice ?? undefined,
                salePrice: dto.salePrice ?? undefined,
                stockQuantity: dto.stockQuantity ?? undefined,
                lowStockThreshold: dto.lowStockThreshold ?? undefined,
              }
            : {}),
        },
      });
    }

    return updated;
  }

  // ----------------- Fields only -----------------
  /**
   * Writes the given product fields and nothing else: the name, status,
   * main photo, description, SEO title and description, and metadata
   * (where the page's copy sections live). For the AI Assistant's
   * confirmed changes. updateProduct can't be used for them: on a simple
   * product whose variant has a title (a Shopify import's "Default
   * Title"), its default-variant upsert finds no untitled variant and adds
   * a ₦0 one. The slug stays as it is when the name changes, as it does on
   * the product page.
   */
  async updateProductFields(
    companyId: string,
    productId: string,
    fields: {
      name?: string;
      status?: (typeof productStatusEnum.enumValues)[number];
      defaultImageId?: string;
      description?: string | null;
      seoTitle?: string | null;
      seoDescription?: string | null;
      metadata?: Record<string, unknown>;
    },
    user?: User,
    ip?: string,
  ) {
    const existing = await this.findProductByIdOrThrow(companyId, productId);

    const set: Partial<typeof products.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (fields.name !== undefined) set.name = fields.name;
    if (fields.status !== undefined) set.status = fields.status;
    if (fields.defaultImageId !== undefined) {
      set.defaultImageId = fields.defaultImageId;
    }
    if (fields.description !== undefined) set.description = fields.description;
    if (fields.seoTitle !== undefined) set.seoTitle = fields.seoTitle;
    if (fields.seoDescription !== undefined) {
      set.seoDescription = fields.seoDescription;
    }
    if (fields.metadata !== undefined) set.metadata = fields.metadata;

    const [updated] = await this.db
      .update(products)
      .set(set)
      .where(and(eq(products.companyId, companyId), eq(products.id, productId)))
      .returning()
      .execute();

    if (!updated) throw new NotFoundException('Product not found');

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      const pick = (row: typeof updated) => ({
        name: row.name,
        status: row.status,
        defaultImageId: row.defaultImageId,
        description: row.description,
        seoTitle: row.seoTitle,
        seoDescription: row.seoDescription,
        metadata: row.metadata,
      });
      await this.auditService.logAction({
        action: 'update',
        entity: 'product',
        entityId: updated.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Updated product',
        changes: {
          companyId,
          productId: updated.id,
          fields: Object.keys(fields),
          before: pick(existing),
          after: pick(updated),
        },
      });
    }

    return updated;
  }

  // ----------------- Delete (soft) -----------------

  async deleteProduct(
    companyId: string,
    productId: string,
    user?: User,
    ip?: string,
  ) {
    const existing = await this.findProductByIdOrThrow(companyId, productId);

    // Soft delete: mark deletedAt; you may also want to set status = 'archived'
    const [deleted] = await this.db
      .update(products)
      .set({
        deletedAt: new Date(),
        status: 'archived',
      })
      .where(and(eq(products.companyId, companyId), eq(products.id, productId)))
      .returning()
      .execute();

    if (!deleted) {
      throw new NotFoundException('Product not found');
    }

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'delete',
        entity: 'product',
        entityId: productId,
        userId: user.id,
        ipAddress: ip,
        details: 'Soft deleted product',
        changes: {
          companyId,
          productId,
          name: existing.name,
          slug: existing.slug,
        },
      });
    }

    return { success: true };
  }

  // ----------------- Categories Mapping -----------------

  async assignCategories(
    companyId: string,
    productId: string,
    dto: AssignProductCategoriesInput,
    user?: User,
    ip?: string,
  ) {
    await this.findProductByIdOrThrow(companyId, productId);

    const categoryIds = dto.categoryIds ?? [];

    if (categoryIds.length) {
      // Validate categories belong to this company
      const cats = await this.db
        .select({ id: categories.id })
        .from(categories)
        .where(eq(categories.companyId, companyId))
        .execute();

      const validIds = new Set(cats.map((c) => c.id));
      const invalid = categoryIds.filter((id) => !validIds.has(id));

      if (invalid.length > 0) {
        throw new BadRequestException(
          `Some categories do not belong to this company: ${invalid.join(', ')}`,
        );
      }
    }

    // Remove previous mappings
    await this.db
      .delete(productCategories)
      .where(eq(productCategories.productId, productId))
      .execute();

    let inserted: (typeof productCategories.$inferSelect)[] = [];
    if (categoryIds.length) {
      inserted = await this.db
        .insert(productCategories)
        .values(
          categoryIds.map((categoryId) => ({
            productId,
            categoryId,
            companyId,
          })),
        )
        .returning()
        .execute();
    }

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'product_categories',
        entityId: productId,
        userId: user.id,
        ipAddress: ip,
        details: 'Updated categories assigned to product',
        changes: {
          companyId,
          productId,
          categoryIds,
        },
      });
    }

    return inserted;
  }

  /**
   * The category picked in the admin's product filter and every live
   * category under it. Scoped by company alone, unlike
   * getCategoryAndDescendantIds: the admin list can span every store, and
   * a company-wide category has no store_id for that helper to match.
   * Empty when the category is not this company's.
   */
  private async categoryFilterIds(companyId: string, categoryId: string) {
    const res = await this.db.execute(sql`
      WITH RECURSIVE tree AS (
        SELECT id FROM ${categories}
        WHERE company_id = ${companyId}
          AND id = ${categoryId}
          AND deleted_at IS NULL
        UNION
        SELECT c.id FROM ${categories} c
        JOIN tree t ON c.parent_id = t.id
        WHERE c.company_id = ${companyId}
          AND c.deleted_at IS NULL
      )
      SELECT id FROM tree
    `);
    return ((res as any).rows ?? []).map((r: any) => r.id as string);
  }

  // ----------------Helper of Collections and Pages --------------

  /**
   * The collection itself plus every active collection under it. The
   * collection asked for counts even when hidden, so an old link to it
   * still lists its products. A hidden collection lower down is left out
   * with its branch, matching the storefront's collection list. UNION
   * rather than UNION ALL, so a parent loop set in the admin can't spin.
   */
  private async getCategoryAndDescendantIds(
    companyId: string,
    storeId: string,
    categoryId: string,
  ) {
    const res = await this.db.execute(sql`
    WITH RECURSIVE subcats AS (
      SELECT id
      FROM ${categories}
      WHERE company_id = ${companyId}
        AND store_id = ${storeId}
        AND id = ${categoryId}
        AND deleted_at IS NULL

      UNION

      SELECT c.id
      FROM ${categories} c
      JOIN subcats s ON c.parent_id = s.id
      WHERE c.company_id = ${companyId}
        AND c.store_id = ${storeId}
        AND c.deleted_at IS NULL
        AND c.is_active = true
    )
    SELECT id FROM subcats
  `);

    const ids = (res as any).rows?.map((r: any) => r.id) ?? [categoryId];
    return ids as string[];
  }

  // Add these types somewhere appropriate (top of file or near the method)

  async listCollectionProductsByCategorySlug(
    companyId: string,
    storeId: string,
    categorySlug: string,
    query: ProductQueryInput,
  ): Promise<
    CollectionResponse<ReturnType<typeof mapProductToCollectionListResponse>>
  > {
    const { search, status, limit = 12, offset = 0, order } = query;
    const effectiveStatus = status ?? 'active';
    const attr = query.attr ?? {};

    /* ================= CACHE KEY ================= */
    const stableAttr = Object.fromEntries(
      Object.entries(attr)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, Array.isArray(v) ? [...v].sort() : v]),
    );

    const cacheKey = [
      'catalog',
      'collections',
      'products',
      'byCategorySlug',
      'v10', // bump when the row shape/formula changes (v10: date_created)
      storeId,
      categorySlug,
      JSON.stringify({
        search: search ?? null,
        status: effectiveStatus,
        limit,
        offset,
        attr: stableAttr,
        order: order ?? null,
      }),
    ];

    return this.cache.getOrSetVersioned(companyId, cacheKey, async () => {
      const currency = storeId ? await this.getStoreCurrency(storeId) : 'NGN';

      /* ================= CATEGORY ================= */
      const [category] = await this.db
        .select({
          id: categories.id,
          name: categories.name,
          slug: categories.slug,
          description: categories.description,
          afterContentHtml: categories.afterContentHtml,
          metaTitle: categories.metaTitle,
          metaDescription: categories.metaDescription,
          imageUrl: media.url,
          imageAltText: media.altText,
        })
        .from(categories)
        .leftJoin(
          media,
          and(
            eq(media.companyId, categories.companyId),
            eq(media.storeId, categories.storeId),
            eq(media.id, (categories as any).imageMediaId),
            isNull(media.deletedAt),
          ),
        )
        .where(
          and(
            eq(categories.companyId, companyId),
            eq(categories.storeId, storeId),
            eq(categories.slug, categorySlug),
            isNull(categories.deletedAt),
          ),
        )
        .limit(1)
        .execute();

      if (!category) return { category: null, products: [] };

      const categoryForResponse: CollectionCategory = {
        id: category.id,
        name: category.name,
        slug: category.slug,
        description: category.description ?? null,
        afterContentHtml: category.afterContentHtml ?? null,
        metaTitle: category.metaTitle ?? null,
        metaDescription: category.metaDescription ?? null,
        imageUrl: category.imageUrl ?? null,
        imageAltText: category.imageAltText ?? null,
      };

      /* ================= CATEGORY IDS ================= */
      const hasChild = await this.db.query.categories.findFirst({
        where: (c, { and, eq, isNull }) =>
          and(
            eq(c.companyId, companyId),
            eq(c.storeId, storeId),
            eq(c.parentId, category.id),
            isNull(c.deletedAt),
          ),
        columns: { id: true },
      });

      const categoryIds = hasChild
        ? await this.getCategoryAndDescendantIds(
            companyId,
            storeId,
            category.id,
          )
        : [category.id];

      /* ================= PRODUCT IDS ================= */
      const whereSql: any[] = [
        sql`${products.companyId} = ${companyId}`,
        sql`${products.storeId} = ${storeId}`,
        sql`${products.status} = ${effectiveStatus}`,
        sql`${products.deletedAt} IS NULL`,
        sql`EXISTS (
        SELECT 1 FROM ${productCategories} pc
        WHERE pc.company_id = ${companyId}
          AND pc.product_id = ${products.id}
          AND pc.category_id IN (${sql.join(
            categoryIds.map((id) => sql`${id}`),
            sql`, `,
          )})
      )`,
        sql`EXISTS (
        SELECT 1 FROM ${productChannels} pcx
        WHERE pcx.product_id = ${products.id}
          AND pcx.channel = 'storefront'
      )`,
      ];

      if (search) whereSql.push(sql`${products.name} ILIKE ${`%${search}%`}`);

      for (const [attrName, attrValue] of Object.entries(attr)) {
        const values = Array.isArray(attrValue) ? attrValue : [attrValue];

        whereSql.push(sql`
        EXISTS (
          SELECT 1
          FROM ${productOptions} po
          JOIN ${productOptionValues} pov
            ON pov.company_id = po.company_id
           AND pov.product_option_id = po.id
          WHERE po.company_id = ${companyId}
            AND po.product_id = ${products.id}
            AND po.name = ${attrName}
            AND pov.value IN (${sql.join(
              values.map((v) => sql`${v}`),
              sql`, `,
            )})
        )
      `);
      }

      // The order set in the category itself. Products that are only in a
      // category under it have no place there, so they follow.
      const placed = sql`FROM ${productCategories} placed
        WHERE placed.company_id = ${companyId}
          AND placed.product_id = ${products.id}
          AND placed.category_id = ${category.id}`;
      const newest = sql`${products.createdAt} DESC`;
      const orderBy =
        order === 'category'
          ? [
              sql`(SELECT placed.pinned ${placed}) DESC NULLS LAST`,
              sql`(SELECT placed.position ${placed}) ASC NULLS LAST`,
              newest,
              // Products added together must not swap places between pages.
              sql`${products.id} DESC`,
            ]
          : [newest];

      const idRows = await this.db
        .select({ id: products.id })
        .from(products)
        .where(sql`${sql.join(whereSql, sql` AND `)}`)
        .orderBy(...orderBy)
        .limit(limit)
        .offset(offset)
        .execute();

      const productIds = idRows.map((r) => r.id);
      if (!productIds.length)
        return { category: categoryForResponse, products: [] };

      /* ================= PRODUCT GRAPH ================= */
      const fullProducts = await this.db.query.products.findMany({
        where: (p, { and, eq, inArray, isNull }) =>
          and(
            eq(p.companyId, companyId),
            eq(p.storeId, storeId),
            inArray(p.id, productIds),
            isNull(p.deletedAt),
          ),
        with: {
          defaultImage: true,
          images: true,
          options: { with: { values: { with: { color: true } } } },
          // Specs ride along on the relation the storefront already
          // loads: a handful of rows per product, and the blocks they
          // drive are rendered on the same page as the options.
          specs: true,
          productCategories: { with: { category: true } },
          // Colour swatches + hover image-swap on the storefront card read
          // variations off each product — only meaningful for variable
          // products, but cheap enough to include for the whole page.
          variants: {
            where: (v, { and, eq, isNull }) =>
              and(eq(v.isActive, true), isNull(v.deletedAt)),
            with: { image: true },
          },
        },
      });

      const fullById = new Map(fullProducts.map((p) => [p.id, p]));
      const ordered = productIds
        .map((id) => fullById.get(id))
        .filter(Boolean) as any[];

      // Per-variant stock — mapVariantToWooLike (used to build `variations`
      // below) reads variant.stock; the relational `variants` query above
      // doesn't compute it, so without this every card variant would show
      // as out of stock regardless of real inventory.
      const allVariantIds = ordered.flatMap((p) =>
        (p.variants ?? []).map((v: any) => v.id),
      );

      if (allVariantIds.length) {
        const onlineLocationIds = await this.resolveOnlineLocationIds(
          companyId,
          storeId,
        );

        const variantStockRows = await this.db
          .select({
            variantId: inventoryItems.productVariantId,
            stock: ONLINE_SELLABLE,
          })
          .from(inventoryItems)
          .where(
            and(
              eq(inventoryItems.companyId, companyId),
              inArray(inventoryItems.productVariantId, allVariantIds),
              onlineLocationIds.length
                ? inArray(inventoryItems.locationId, onlineLocationIds)
                : undefined,
            ),
          )
          .groupBy(inventoryItems.productVariantId)
          .execute();

        const stockByVariantId = new Map<string, number>();
        for (const r of variantStockRows) {
          stockByVariantId.set(r.variantId, Number(r.stock ?? 0));
        }

        for (const p of ordered) {
          p.variants = (p.variants ?? []).map((v: any) => ({
            ...v,
            stock: stockByVariantId.get(v.id) ?? 0,
          }));
        }
      }

      /* ================= RATINGS ================= */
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
            reviewsPluginOn(),
            inArray(productReviews.productId, productIds),
            eq(productReviews.isApproved, true),
            sql`${productReviews.deletedAt} IS NULL`,
          ),
        )
        .groupBy(productReviews.productId)
        .execute();

      const ratingsByProduct = new Map<
        string,
        { rating_count: number; average_rating: number }
      >();

      for (const r of ratingRows) {
        if (!r.productId) continue; // service reviews
        ratingsByProduct.set(r.productId, {
          rating_count: Number(r.ratingCount ?? 0),
          average_rating: Number(r.averageRating ?? 0),
        });
      }

      /* ================= PRICING (SALE AWARE) ================= */
      const priceRows = await this.db
        .select({
          productId: productVariants.productId,

          minRegular: sql<
            string | null
          >`MIN(NULLIF(${productVariants.regularPrice}, 0))`,
          maxRegular: sql<
            string | null
          >`MAX(NULLIF(${productVariants.regularPrice}, 0))`,

          minSale: sql<string | null>`
          MIN(
            CASE
              WHEN ${productVariants.salePrice} > 0
               AND ${productVariants.salePrice} < ${productVariants.regularPrice}
              THEN ${productVariants.salePrice}
              ELSE NULL
            END
          )
        `,

          onSale: sql<number>`
          CASE
            WHEN SUM(
              CASE
                WHEN ${productVariants.salePrice} > 0
                 AND ${productVariants.salePrice} < ${productVariants.regularPrice}
                THEN 1 ELSE 0
              END
            ) > 0 THEN 1 ELSE 0
          END
        `,
        })
        .from(productVariants)
        .where(
          and(
            eq(productVariants.companyId, companyId),
            inArray(productVariants.productId, productIds),
            sql`${productVariants.deletedAt} IS NULL`,
            eq(productVariants.isActive, true),
          ),
        )
        .groupBy(productVariants.productId)
        .execute();

      /* ================= STOCK ================= */
      // Sellable stock per variant is available minus reserved minus the
      // safety-stock buffer, floored at 0 — same formula the admin
      // inventory page and cart hard-check use.
      const onlineLocationIds = await this.resolveOnlineLocationIds(
        companyId,
        storeId,
      );

      const stockRows = await this.db
        .select({
          productId: productVariants.productId,
          stock: productOnlineSellable(onlineLocationIds),
        })
        .from(productVariants)
        .where(
          and(
            eq(productVariants.companyId, companyId),
            inArray(productVariants.productId, productIds),
            sql`${productVariants.deletedAt} IS NULL`,
            eq(productVariants.isActive, true),
          ),
        )
        .groupBy(productVariants.productId)
        .execute();

      const stockByProduct = new Map<string, number>();
      for (const r of stockRows) {
        stockByProduct.set(r.productId, Number(r.stock ?? 0));
      }

      const priceByProduct = new Map<
        string,
        {
          minRegular: number;
          maxRegular: number;
          minSale: number;
          onSale: boolean;
        }
      >();

      for (const r of priceRows) {
        priceByProduct.set(r.productId, {
          minRegular: Number(r.minRegular ?? 0),
          maxRegular: Number(r.maxRegular ?? r.minRegular ?? 0),
          minSale: Number(r.minSale ?? 0),
          onSale: Number(r.onSale) === 1,
        });
      }

      /* ================= MAP ================= */
      const productsList = ordered.map((p) => {
        const ratings = ratingsByProduct.get(p.id) ?? {
          rating_count: 0,
          average_rating: 0,
        };

        const price = priceByProduct.get(p.id) ?? {
          minRegular: 0,
          maxRegular: 0,
          minSale: 0,
          onSale: false,
        };

        return mapProductToCollectionListResponse(
          {
            ...p,
            rating_count: ratings.rating_count,
            average_rating: ratings.average_rating,
            stock: stockByProduct.get(p.id) ?? 0,
            ...price,
          } as any,
          currency,
        );
      });

      return {
        category: categoryForResponse,
        products: productsList,
      };
    });
  }

  async listProductsGroupedUnderParentCategory(
    companyId: string,
    storeId: string,
    parentCategoryId: string,
    query: ProductQueryInput,
  ) {
    const { status, search, limit = 8, offset = 0 } = query;
    const effectiveStatus = status ?? 'active';

    const currency = storeId ? await this.getStoreCurrency(storeId) : 'NGN';

    // 0) Fetch parent category (SEO should come from here)
    const parent = await this.db
      .select({
        id: categories.id,
        name: categories.name,
        slug: categories.slug,
        description: categories.description,
        imageUrl: media.url,
        imageAltText: media.altText,
        afterContentHtml: categories.afterContentHtml,
        metaTitle: categories.metaTitle,
        metaDescription: categories.metaDescription,
      })
      .from(categories)
      .leftJoin(
        media,
        and(
          eq(media.companyId, categories.companyId),
          eq(media.storeId, categories.storeId),
          eq(media.id, (categories as any).imageMediaId),
          isNull(media.deletedAt),
        ),
      )
      .where(
        and(
          eq(categories.companyId, companyId),
          eq(categories.storeId, storeId),
          eq(categories.id, parentCategoryId),
          sql`${categories.deletedAt} IS NULL`,
        ),
      )
      .limit(1)
      .execute()
      .then((r) => r[0]);

    if (!parent?.id) return { parent: null, groups: [], exploreMore: [] };

    // 1) fetch direct child categories (buckets) - ✅ NO SEO META on children
    const childCats = await this.db
      .select({
        id: categories.id,
        name: categories.name,
        slug: categories.slug,
        description: categories.description,
        imageUrl: media.url,
        imageAltText: media.altText,
        afterContentHtml: categories.afterContentHtml,
        // ❌ metaTitle/metaDescription removed from children
      })
      .from(categories)
      .leftJoin(
        media,
        and(
          eq(media.companyId, categories.companyId),
          eq(media.storeId, categories.storeId),
          eq(media.id, (categories as any).imageMediaId),
          isNull(media.deletedAt),
        ),
      )
      .where(
        and(
          eq(categories.companyId, companyId),
          eq(categories.storeId, storeId),
          eq(categories.parentId, parentCategoryId),
          sql`${categories.deletedAt} IS NULL`,
          // a hidden collection gets no group on the hub
          eq(categories.isActive, true),
        ),
      )
      // the admin's order first, as the collection list uses it
      .orderBy(categories.position, categories.name)
      .execute();

    // If parent has no children, still return parent + exploreMore
    const childCatIds = childCats.map((c) => c.id);

    const exploreMore = await this.db
      .select({
        id: categories.id,
        name: categories.name,
        slug: categories.slug,
        imageUrl: media.url,
      })
      .from(categories)
      .leftJoin(
        media,
        and(
          eq(media.companyId, categories.companyId),
          eq(media.storeId, categories.storeId),
          eq(media.id, (categories as any).imageMediaId),
          isNull(media.deletedAt),
        ),
      )
      .where(
        and(
          eq(categories.companyId, companyId),
          eq(categories.storeId, storeId),
          sql`${categories.deletedAt} IS NULL`,
          eq(categories.isActive, true),

          // ✅ require image
          isNotNull(media.url),

          // not the parent
          sql`${categories.id} <> ${parentCategoryId}`,

          // not direct children under the parent
          childCatIds.length
            ? sql`${categories.id} NOT IN (${sql.join(
                childCatIds.map((id) => sql`${id}`),
                sql`, `,
              )})`
            : sql`TRUE`,

          // must not be under the parent (directly)
          sql`${categories.parentId} <> ${parentCategoryId}`,
        ),
      )
      .orderBy(sql`RANDOM()`)
      .limit(3)
      .execute();

    // If no child categories, return now (still with exploreMore)
    if (childCats.length === 0) {
      return { parent, groups: [], exploreMore };
    }

    // 2) pick products for those categories with per-category pagination.
    // A group holds the products of its collection and of every active
    // collection under it. With three levels (Sleep > Bed Linen >
    // Pillowcases) products sit on the bottom level, so counting only
    // direct links left a top-level hub's groups empty. A product in two
    // collections of the same group shows once. UNION stops a parent loop.
    const productRows = await this.db.execute(sql`
    WITH RECURSIVE bucket_tree AS (
      SELECT c.id AS category_id, c.id AS bucket_id
      FROM ${categories} c
      WHERE c.id IN (${sql.join(
        childCatIds.map((id) => sql`${id}`),
        sql`, `,
      )})

      UNION

      SELECT c.id, t.bucket_id
      FROM ${categories} c
      JOIN bucket_tree t ON c.parent_id = t.category_id
      WHERE c.company_id = ${companyId}
        AND c.store_id = ${storeId}
        AND c.deleted_at IS NULL
        AND c.is_active = true
    ),
    bucket_products AS (
      SELECT DISTINCT t.bucket_id, pc.product_id
      FROM bucket_tree t
      JOIN ${productCategories} pc
        ON pc.category_id = t.category_id
       AND pc.company_id = ${companyId}
    ),
    ranked AS (
      SELECT
        bp.bucket_id AS category_id,
        p.id         AS product_id,
        ROW_NUMBER() OVER (
          PARTITION BY bp.bucket_id
          ORDER BY p.created_at DESC
        ) AS rn
      FROM bucket_products bp
      JOIN ${products} p
        ON p.company_id = ${companyId}
       AND p.id = bp.product_id
      WHERE p.store_id = ${storeId}
        AND p.status = ${effectiveStatus}
        AND p.deleted_at IS NULL
        AND EXISTS (
          SELECT 1 FROM ${productChannels} pcx
          WHERE pcx.product_id = p.id
            AND pcx.channel = 'storefront'
        )
        ${search ? sql`AND p.name ILIKE ${`%${search}%`}` : sql``}
    )
    SELECT category_id, product_id
    FROM ranked
    WHERE rn > ${offset} AND rn <= ${offset + limit}
  `);

    const pairs: { category_id: string; product_id: string }[] = ((
      productRows as any
    ).rows ?? []) as any[];

    if (pairs.length === 0) {
      return {
        parent,
        groups: childCats.map((c) => ({ category: c, products: [] })),
        exploreMore,
      };
    }

    const productIds = [...new Set(pairs.map((x) => x.product_id))];

    // 3) fetch base product info + default image
    const base = await this.db
      .select({
        id: products.id,
        name: products.name,
        slug: products.slug,
        createdAt: products.createdAt,
        status: products.status,
        productType: products.productType,
        imageUrl: productImages.url,
      })
      .from(products)
      .leftJoin(
        productImages,
        and(
          eq(productImages.companyId, products.companyId),
          eq(productImages.id, products.defaultImageId),
        ),
      )
      .where(
        and(
          eq(products.companyId, companyId),
          eq(products.storeId, storeId),
          inArray(products.id, productIds),
        ),
      )
      .execute();

    const baseById = new Map(base.map((p) => [p.id, p]));

    // Second gallery image per product — the storefront card crossfades
    // to this on hover. Only the default image was ever joined above.
    const secondImageByProduct = new Map<string, string>();

    if (productIds.length) {
      const galleryRows = await this.db
        .select({
          productId: productImages.productId,
          url: productImages.url,
          position: productImages.position,
        })
        .from(productImages)
        .where(
          and(
            eq(productImages.companyId, companyId),
            inArray(productImages.productId, productIds),
            isNull(productImages.deletedAt),
            photosOnly(productImages.mimeType),
          ),
        )
        .orderBy(productImages.position)
        .execute();

      for (const row of galleryRows) {
        if (!row.productId) continue;
        const defaultUrl = baseById.get(row.productId)?.imageUrl;
        if (defaultUrl === row.url) continue;
        if (secondImageByProduct.has(row.productId)) continue;
        secondImageByProduct.set(row.productId, row.url);
      }
    }

    // Scope stock to the locations online checkout actually fulfils from
    // (see resolveOnlineLocationIds) — otherwise this badge includes
    // retail/pickup-only inventory customers can't buy online.
    const onlineLocationIds = await this.resolveOnlineLocationIds(
      companyId,
      storeId,
    );

    // 4) aggregates (stock/price) — sellable stock per variant is
    // available minus reserved minus the safety-stock buffer, floored at
    // 0 (same formula as the admin inventory page / cart hard-check).
    const stockPriceRows = await this.db
      .select({
        productId: productVariants.productId,
        stock: productOnlineSellable(onlineLocationIds),
        minPrice: sql<
          string | null
        >`MIN(NULLIF(${productVariants.regularPrice}, 0))`,
        maxPrice: sql<
          string | null
        >`MAX(NULLIF(${productVariants.regularPrice}, 0))`,
        minSale: sql<string | null>`
      MIN(
        CASE
          WHEN ${productVariants.salePrice} > 0
           AND ${productVariants.salePrice} < ${productVariants.regularPrice}
          THEN ${productVariants.salePrice}
          ELSE NULL
        END
      )
    `,
        // ✅ add: any on sale?
        onSale: sql<number>`
      CASE
        WHEN SUM(
          CASE
            WHEN ${productVariants.salePrice} > 0
             AND ${productVariants.salePrice} < ${productVariants.regularPrice}
            THEN 1 ELSE 0
          END
        ) > 0 THEN 1 ELSE 0
      END
    `,
      })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.companyId, companyId),
          inArray(productVariants.productId, productIds),
          // Same reasoning as listProducts's stockPriceRows above: a
          // soft-deleted variant's leftover inventory_items rows must not
          // count toward the product's total stock.
          isNull(productVariants.deletedAt),
          eq(productVariants.isActive, true),
        ),
      )
      .groupBy(productVariants.productId)
      .execute();

    const spByProduct = new Map<
      string,
      {
        stock: number;
        minPrice: number | null;
        maxPrice: number | null;
        minSale: number | null;
        onSale: boolean;
      }
    >();
    for (const r of stockPriceRows) {
      spByProduct.set(r.productId, {
        stock: Number(r.stock ?? 0),
        minPrice: r.minPrice == null ? null : Number(r.minPrice),
        maxPrice: r.maxPrice == null ? null : Number(r.maxPrice),
        minSale: r.minSale == null ? null : Number(r.minSale),
        onSale: Number(r.onSale ?? 0) === 1,
      });
    }

    // 5) aggregates (ratings)
    const ratingRows = await this.db
      .select({
        productId: productReviews.productId,
        ratingCount: sql<number>`COUNT(*)`,
        averageRating: sql<number>`COALESCE(ROUND(AVG(${productReviews.rating})::numeric, 2), 0)`,
      })
      .from(productReviews)
      .where(
        and(
          eq(productReviews.companyId, companyId),
          reviewsPluginOn(),
          inArray(productReviews.productId, productIds),
          eq(productReviews.isApproved, true),
          sql`${productReviews.deletedAt} IS NULL`,
        ),
      )
      .groupBy(productReviews.productId)
      .execute();

    const ratingsByProduct = new Map<
      string,
      { ratingCount: number; averageRating: number }
    >();
    for (const r of ratingRows) {
      if (!r.productId) continue; // service reviews
      ratingsByProduct.set(r.productId, {
        ratingCount: Number(r.ratingCount ?? 0),
        averageRating: Number(r.averageRating ?? 0),
      });
    }

    // 5.5) Options + variants — only for variable products. Storefront
    // cards (colour swatches, hover image-swap) read attributes/
    // variations off each product, same as the plain Shop listing
    // (ProductsService.listProducts) and the single-product detail page.
    const variableProductIds = productIds.filter(
      (id) => baseById.get(id)?.productType === 'variable',
    );

    const optionsByProduct = new Map<
      string,
      {
        id: string;
        name: string;
        position: number | null;
        values: { value: string }[];
      }[]
    >();

    if (variableProductIds.length) {
      const optionRows = await this.db.query.productOptions.findMany({
        where: (o, { and, eq, inArray }) =>
          and(
            eq(o.companyId, companyId),
            inArray(o.productId, variableProductIds),
          ),
        with: { values: { with: { color: true } } },
      });

      for (const o of optionRows) {
        const list = optionsByProduct.get(o.productId) ?? [];
        list.push({
          id: o.id,
          name: o.name,
          position: o.position,
          values: (o.values ?? []).map((v) => ({ value: v.value })),
        });
        optionsByProduct.set(o.productId, list);
      }
    }

    const variantsByProduct = new Map<
      string,
      (typeof productVariants.$inferSelect & {
        image: typeof productImages.$inferSelect | null;
        stock: number;
      })[]
    >();

    if (variableProductIds.length) {
      const variantRows = await this.db
        .select({
          variant: productVariants,
          image: productImages,
        })
        .from(productVariants)
        .leftJoin(
          productImages,
          and(
            eq(productImages.companyId, productVariants.companyId),
            eq(productImages.id, productVariants.imageId),
          ),
        )
        .where(
          and(
            eq(productVariants.companyId, companyId),
            inArray(productVariants.productId, variableProductIds),
            sql`${productVariants.deletedAt} IS NULL`,
            eq(productVariants.isActive, true),
          ),
        )
        .execute();

      // Per-variant stock — mapVariantToWooLike reads variant.stock to
      // build stock_quantity/stock_status; without this every card
      // variant shows as out of stock regardless of real inventory.
      const variantIds = variantRows.map((r) => r.variant.id);
      const stockByVariantId = new Map<string, number>();

      if (variantIds.length) {
        const variantStockRows = await this.db
          .select({
            variantId: inventoryItems.productVariantId,
            stock: ONLINE_SELLABLE,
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

        for (const r of variantStockRows) {
          stockByVariantId.set(r.variantId, Number(r.stock ?? 0));
        }
      }

      for (const r of variantRows) {
        const list = variantsByProduct.get(r.variant.productId) ?? [];
        list.push({
          ...r.variant,
          image: r.image,
          stock: stockByVariantId.get(r.variant.id) ?? 0,
        });
        variantsByProduct.set(r.variant.productId, list);
      }
    }

    // 6) build grouped response
    const productsByCategory = new Map<string, any[]>();
    for (const { category_id, product_id } of pairs) {
      const b = baseById.get(product_id);
      if (!b) continue;

      const sp = spByProduct.get(product_id) ?? {
        stock: 0,
        minPrice: null,
        maxPrice: null,
        minSale: null,
        onSale: false,
      };

      const rt = ratingsByProduct.get(product_id) ?? {
        ratingCount: 0,
        averageRating: 0,
      };

      const minRegular = Number(sp.minPrice ?? 0);
      const maxRegular = Number(sp.maxPrice ?? sp.minPrice ?? 0);

      const onSale = Boolean(sp.onSale);
      const minSale = sp.minSale == null ? null : Number(sp.minSale);

      const secondImageUrl = secondImageByProduct.get(product_id) ?? null;

      const images = [
        ...(b.imageUrl
          ? [{ id: 'default', src: b.imageUrl ?? '', alt: null }]
          : []),
        ...(secondImageUrl
          ? [{ id: 'second', src: secondImageUrl ?? '', alt: null }]
          : []),
      ];

      const options = optionsByProduct.get(product_id) ?? [];
      const variants = variantsByProduct.get(product_id) ?? [];
      const productForMapping = { options, variants } as any;

      const attributes = mapProductAttributes(productForMapping);
      const variations = variants.map((v) =>
        mapVariantToWooLike(v as any, productForMapping),
      );

      // keep your old `price` behavior (min regular)
      const productDto = {
        id: b.id,
        name: b.name,
        slug: b.slug,
        images,

        stock: sp.stock,

        // ✅ keep existing fields
        price: String(minRegular),
        regular_price: String(minRegular),

        // ✅ add sale fields
        sale_price: onSale && minSale ? String(minSale) : null,
        on_sale: onSale,

        // ✅ discount-aware html (otherwise same range)
        price_html: buildDiscountAwarePriceHtml(
          minRegular,
          maxRegular,
          minSale,
          onSale,
          currency,
        ),

        averageRating: rt.averageRating,
        ratingCount: rt.ratingCount,

        // Colour swatches + hover image-swap on the storefront card read
        // these — only populated for variable products.
        attributes,
        variations,
      };

      const list = productsByCategory.get(category_id) ?? [];
      list.push(productDto);
      productsByCategory.set(category_id, list);
    }

    return {
      parent,
      groups: childCats.map((c) => ({
        category: c,
        products: productsByCategory.get(c.id) ?? [],
      })),
      exploreMore,
    };
  }

  async listProductsGroupedUnderParentCategorySlug(
    companyId: string,
    storeId: string,
    parentSlug: string,
    query: ProductQueryInput,
  ) {
    const parent = await this.db
      .select({ id: categories.id })
      .from(categories)
      .where(
        and(
          eq(categories.companyId, companyId),
          eq(categories.storeId, storeId),
          eq(categories.slug, parentSlug),
          sql`${categories.deletedAt} IS NULL`,
        ),
      )
      .limit(1)
      .execute()
      .then((r) => r[0]);

    if (!parent?.id) return { parent: null, groups: [], exploreMore: [] };

    return this.listProductsGroupedUnderParentCategory(
      companyId,
      storeId,
      parent.id,
      query,
    );
  }

  private async ensureSkuUnique(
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
}
