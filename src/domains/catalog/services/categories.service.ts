// src/modules/catalog/services/categories.service.ts
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, ilike, inArray, isNull, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companies,
  products,
  categories,
  productCategories,
  productChannels,
  media,
  productImages,
  productVariants,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import { CreateCategoryInput } from '../input/categories/create-category.type';
import { UpdateCategoryInput } from '../input/categories/update-category.type';
import { AssignCategoriesInput } from '../input/categories/assign-categories.type';
import { slugify } from '../utils/slugify';
import { visibleStorefrontCategories } from './storefront-category-visibility';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { MediaService } from 'src/domains/media/media.service';

@Injectable()
export class CategoriesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly audit: AuditLogService,
    private readonly aws: AwsService,
    private readonly mediaService: MediaService,
  ) {}

  // ----------------- Helpers -----------------

  async assertCompanyExists(companyId: string) {
    const company = await this.db.query.companies.findFirst({
      where: eq(companies.id, companyId),
    });

    if (!company) throw new NotFoundException('Company not found');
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

  async findCategoryByIdOrThrow(companyId: string, categoryId: string) {
    const category = await this.db.query.categories.findFirst({
      where: and(
        eq(categories.companyId, companyId),
        eq(categories.id, categoryId),
      ),
    });

    if (!category) {
      throw new NotFoundException(
        `Category not found for company ${companyId}`,
      );
    }
    return category;
  }

  async assertCategoriesBelongToCompany(
    companyId: string,
    categoryIds: string[],
  ) {
    if (!categoryIds.length) return;

    const rows = await this.db
      .select({ id: categories.id })
      .from(categories)
      .where(
        and(
          eq(categories.companyId, companyId),
          inArray(categories.id, categoryIds),
        ),
      )
      .execute();

    const found = new Set(rows.map((r) => r.id));
    const missing = categoryIds.filter((id) => !found.has(id));

    if (missing.length > 0) {
      throw new BadRequestException(
        `Some categories do not belong to this company: ${missing.join(', ')}`,
      );
    }
  }

  async assertParentValid(
    companyId: string,
    parentId?: string | null,
    categoryIdBeingUpdated?: string,
  ) {
    if (!parentId) return;

    if (categoryIdBeingUpdated && parentId === categoryIdBeingUpdated) {
      throw new BadRequestException('Category cannot have itself as parent');
    }

    const parent = await this.db.query.categories.findFirst({
      where: and(
        eq(categories.companyId, companyId),
        eq(categories.id, parentId),
        isNull(categories.deletedAt),
      ),
      columns: { id: true },
    });

    if (!parent) throw new BadRequestException('Parent category not found');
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

  private async createMediaFromBase64OrThrow(params: {
    companyId: string;
    storeId: string;
    base64Image: string;
    fileNameHint?: string | null;
    mimeType?: string | null;
    altText?: string | null;
    folder?: string | null; // e.g. "categories"
    tag?: string | null; // e.g. category slug
  }): Promise<{ id: string; url: string }> {
    const { companyId, storeId, base64Image } = params;

    const mimeType = (params.mimeType ?? 'image/jpeg').trim() || 'image/jpeg';

    const safeProvidedName = this.sanitizeFileName(params.fileNameHint);
    const extFromMime = mimeType.startsWith('image/')
      ? `.${mimeType.split('/')[1] || 'jpg'}`
      : '.bin';

    const fileName =
      safeProvidedName && safeProvidedName.includes('.')
        ? safeProvidedName
        : safeProvidedName
          ? `${safeProvidedName}${extFromMime}`
          : `category-${Date.now()}${extFromMime}`;

    // validate base64 + compute metadata
    const normalized = base64Image.includes(',')
      ? base64Image.split(',')[1]
      : base64Image;

    let buffer: Buffer;
    try {
      buffer = Buffer.from(normalized, 'base64');
    } catch {
      throw new BadRequestException('Invalid base64Image');
    }

    const size = buffer.byteLength;

    let width: number | null = null;
    let height: number | null = null;

    if (mimeType.startsWith('image/')) {
      try {
        const sharpMod = await import('sharp');
        const sharpFn: any = (sharpMod as any).default ?? sharpMod;
        const meta = await sharpFn(buffer).metadata();
        width = meta.width ?? null;
        height = meta.height ?? null;
      } catch {
        // non-fatal
      }
    }

    // Upload
    const url = await this.aws.uploadImageToS3(
      companyId,
      fileName,
      base64Image,
    );
    const storageKey = this.extractStorageKeyFromUrl(url);

    const [row] = await this.db
      .insert(media)
      .values({
        id: defaultId(), // optional: drizzle default already handles it; remove if you prefer
        companyId,
        storeId,
        fileName,
        mimeType,
        url,
        storageKey: storageKey ?? null,
        size,
        width,
        height,
        altText: params.altText ?? null,
        folder: params.folder ?? 'categories',
        tag: params.tag ?? null,
      })
      .returning({ id: media.id, url: media.url })
      .execute();

    if (!row) throw new BadRequestException('Failed to create media');
    return row;
  }

  private async assertMediaBelongsToCompanyAndStore(params: {
    companyId: string;
    storeId: string;
    mediaId: string;
  }) {
    const m = await this.db.query.media.findFirst({
      where: (mm, { and, eq, isNull }) =>
        and(
          eq(mm.id, params.mediaId),
          eq(mm.companyId, params.companyId),
          eq(mm.storeId, params.storeId),
          isNull(mm.deletedAt),
        ),
      columns: { id: true },
    });

    if (!m)
      throw new BadRequestException('Invalid mediaId for this store/company');
    return m;
  }

  // ----------------- Read -----------------

  async listCategoriesAdmin(companyId: string, storeId: string) {
    await this.assertCompanyExists(companyId);

    return this.cache.getOrSetVersioned(
      companyId,
      ['catalog', 'categories', 'adminList', storeId],
      async () => {
        const rows = await this.db
          .select({
            id: categories.id,
            name: categories.name,
            slug: categories.slug,
            parentId: categories.parentId,
            position: categories.position,
            isActive: categories.isActive,
            productCount: sql<number>`COUNT(DISTINCT ${productCategories.productId})`,
            imageUrl: media.url,
          })
          .from(categories)
          .leftJoin(
            productCategories,
            and(
              eq(productCategories.companyId, categories.companyId),
              eq(productCategories.categoryId, categories.id),
            ),
          )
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
              isNull(categories.deletedAt),
            ),
          )
          .groupBy(
            categories.id,
            categories.name,
            categories.slug,
            categories.parentId,
            categories.position,
            categories.isActive,
            media.url,
          )
          .orderBy(categories.position, categories.name)
          .execute();

        return rows.map((r) => ({
          ...r,
          productCount: Number(r.productCount ?? 0),
        }));
      },
    );
  }

  async getCategoryAdmin(
    companyId: string,
    storeId: string,
    categoryId: string,
  ) {
    await this.assertCompanyExists(companyId);

    const row = await this.db
      .select({
        id: categories.id,
        name: categories.name,
        slug: categories.slug,
        parentId: categories.parentId,
        description: categories.description,
        afterContentHtml: categories.afterContentHtml,
        metaTitle: categories.metaTitle,
        metaDescription: categories.metaDescription,
        position: categories.position,
        isActive: categories.isActive,
        createdAt: categories.createdAt,
        updatedAt: categories.updatedAt,

        imageMediaId: (categories as any).imageMediaId,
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
          eq(categories.id, categoryId),
          isNull(categories.deletedAt),
        ),
      )
      .limit(1)
      .execute()
      .then((r) => r[0]);

    if (!row) throw new NotFoundException('Category not found');
    return row;
  }

  async listCategoryProductsAdmin(
    companyId: string,
    storeId: string,
    categoryId: string,
    opts?: { limit?: number; offset?: number; search?: string },
  ) {
    const limit = opts?.limit ?? 50;
    const offset = opts?.offset ?? 0;
    const search = opts?.search?.trim();

    const whereClauses: any[] = [
      eq(productCategories.companyId, companyId),
      eq(productCategories.categoryId, categoryId),

      eq(products.companyId, companyId),
      eq(products.storeId, storeId),
      sql`${products.deletedAt} IS NULL`,
    ];

    if (search) whereClauses.push(ilike(products.name, `%${search}%`));

    return this.db
      .select({
        id: products.id,
        name: products.name,
        status: products.status,

        // ✅ default product image
        imageUrl: productImages.url,

        // ✅ used for drag order (after you add these cols)
        pinned: (productCategories as any).pinned,
        position: (productCategories as any).position,
      })
      .from(productCategories)
      .innerJoin(
        products,
        and(
          eq(products.companyId, productCategories.companyId),
          eq(products.id, productCategories.productId),
        ),
      )
      .leftJoin(
        productImages,
        and(
          eq(productImages.companyId, products.companyId),
          eq(productImages.id, products.defaultImageId),
          sql`${productImages.deletedAt} IS NULL`,
        ),
      )
      .where(and(...whereClauses))
      .orderBy(
        // ✅ merch order first
        sql`${(productCategories as any).pinned} DESC`,
        sql`${(productCategories as any).position} ASC`,

        // ✅ stable fallback
        sql`${products.createdAt} DESC`,
      )
      .limit(limit)
      .offset(offset)
      .execute();
  }

  async getCategoryAdminWithProducts(
    companyId: string,
    storeId: string,
    categoryId: string,
    opts?: { limit?: number; offset?: number; search?: string },
  ) {
    const limit = opts?.limit ?? 50;
    const offset = opts?.offset ?? 0;
    const search = opts?.search?.trim();

    await this.assertCompanyExists(companyId);

    // ✅ category details + category image via media join (inside getCategoryAdmin)
    const category = await this.getCategoryAdmin(
      companyId,
      storeId,
      categoryId,
    );

    // ✅ total count (no images needed here)
    const whereCount: any[] = [
      eq(productCategories.companyId, companyId),
      eq(productCategories.categoryId, categoryId),
      eq(products.companyId, companyId),
      eq(products.storeId, storeId),
      sql`${products.deletedAt} IS NULL`,
    ];
    if (search) whereCount.push(ilike(products.name, `%${search}%`));

    const [{ count }] = await this.db
      .select({ count: sql<number>`COUNT(DISTINCT ${products.id})` })
      .from(productCategories)
      .innerJoin(
        products,
        and(
          eq(products.companyId, productCategories.companyId),
          eq(products.id, productCategories.productId),
        ),
      )
      .where(and(...whereCount))
      .execute();

    const total = Number(count ?? 0);

    // ✅ products list + product default image via productImages join
    const productsList = await this.listCategoryProductsAdmin(
      companyId,
      storeId,
      categoryId,
      { limit, offset, search },
    );

    return {
      category,
      products: productsList,
      total,
      limit,
      offset,
    };
  }

  async reorderCategoryProducts(
    companyId: string,
    categoryId: string,
    items: { productId: string; position: number; pinned?: boolean }[],
  ) {
    if (!items.length) return { success: true };

    await this.db.transaction(async (tx) => {
      for (const it of items) {
        await tx
          .update(productCategories)
          .set({
            position: it.position,
            ...(it.pinned !== undefined ? { pinned: it.pinned } : {}),
          } as any)
          .where(
            and(
              eq(productCategories.companyId, companyId),
              eq(productCategories.categoryId, categoryId),
              eq(productCategories.productId, it.productId),
            ),
          )
          .execute();
      }
    });

    await this.cache.bumpCompanyVersion(companyId);
    return { success: true };
  }

  async getCategories(companyId: string, storeId?: string | null) {
    await this.assertCompanyExists(companyId);

    // your existing behavior
    if (!storeId) return [];

    return this.cache.getOrSetVersioned(
      companyId,
      ['catalog', 'categories', storeId],
      async () => {
        // include image url via join (optional)
        return this.db
          .select({
            id: categories.id,
            companyId: categories.companyId,
            storeId: categories.storeId,
            parentId: categories.parentId,
            name: categories.name,
            slug: categories.slug,
            description: categories.description,
            afterContentHtml: categories.afterContentHtml,
            metaTitle: categories.metaTitle,
            metaDescription: categories.metaDescription,
            position: categories.position,
            isActive: categories.isActive,
            createdAt: categories.createdAt,
            updatedAt: categories.updatedAt,

            imageMediaId: (categories as any).imageMediaId, // if typed in schema, remove any-cast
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
              isNull(categories.deletedAt),
            ),
          )
          .execute();
      },
    );
  }

  async getCategoriesWithLimit(
    companyId: string,
    storeId?: string | null,
    limit?: number,
  ) {
    await this.assertCompanyExists(companyId);

    if (!storeId) return [];

    return this.cache.getOrSetVersioned(
      companyId,
      [
        'catalog',
        'categories',
        storeId,
        'limit',
        (limit ?? 'all').toString(),
        'v2', // bump when the row shape changes (v2: productCount)
      ],
      async () => {
        // Every live row, hidden ones included: whether a collection shows
        // depends on its ancestors, and the limit counts only what shows.
        const rows = await this.db
          .select({
            id: categories.id,
            name: categories.name,
            slug: categories.slug,
            imageUrl: media.url,
            imageAltText: media.altText,
            parentId: categories.parentId,
            isActive: categories.isActive,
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
              isNull(categories.deletedAt),
            ),
          )
          .orderBy(categories.position)
          .execute();

        const visible = visibleStorefrontCategories(rows);
        const shown =
          typeof limit === 'number' ? visible.slice(0, limit) : visible;

        const counts = shown.length
          ? await this.countStorefrontProducts(companyId, storeId)
          : new Map<string, number>();

        // ✅ rewrite to CDN
        return shown.map((r) => ({
          ...r,
          imageUrl: r.imageUrl ?? '',
          productCount: counts.get(r.id) ?? 0,
        }));
      },
    );
  }

  /**
   * How many products a shopper finds in each collection, by its id: the
   * same ones its page lists, so those of the active collections under it
   * count too, each product once. A collection with none is left out.
   * UNION rather than UNION ALL, so a parent loop can't spin.
   */
  private async countStorefrontProducts(companyId: string, storeId: string) {
    const res = await this.db.execute<{ id: string; count: number }>(sql`
      WITH RECURSIVE branch AS (
        SELECT id AS root, id
        FROM ${categories}
        WHERE company_id = ${companyId}
          AND store_id = ${storeId}
          AND deleted_at IS NULL

        UNION

        SELECT b.root, c.id
        FROM ${categories} c
        JOIN branch b ON c.parent_id = b.id
        WHERE c.company_id = ${companyId}
          AND c.store_id = ${storeId}
          AND c.deleted_at IS NULL
          AND c.is_active = true
      )
      SELECT b.root AS id, COUNT(DISTINCT p.id)::int AS count
      FROM branch b
      JOIN ${productCategories} pc
        ON pc.company_id = ${companyId}
       AND pc.category_id = b.id
      JOIN ${products} p
        ON p.company_id = ${companyId}
       AND p.id = pc.product_id
      WHERE p.store_id = ${storeId}
        AND p.status = 'active'
        AND p.deleted_at IS NULL
        AND EXISTS (
          SELECT 1 FROM ${productChannels} ch
          WHERE ch.product_id = p.id
            AND ch.channel = 'storefront'
        )
      GROUP BY b.root
    `);
    return new Map(res.rows.map((r) => [r.id, Number(r.count)]));
  }

  // ----------------- Create -----------------
  async createCategory(
    companyId: string,
    dto: CreateCategoryInput,
    user?: User,
    ip?: string,
  ) {
    await this.assertCompanyExists(companyId);

    if (!dto.storeId) {
      throw new BadRequestException('storeId is required to create categories');
    }

    if (dto.parentId) {
      await this.assertParentValid(companyId, dto.parentId);
    }

    const slug =
      dto.slug && dto.slug.trim().length > 0
        ? slugify(dto.slug)
        : slugify(dto.name);

    const existing = await this.db.query.categories.findFirst({
      where: and(
        eq(categories.companyId, companyId),
        eq(categories.slug, slug),
        eq(categories.storeId, dto.storeId),
        isNull(categories.deletedAt),
      ),
      columns: { id: true },
    });

    if (existing) throw new BadRequestException('Category slug must be unique');

    // ─────────────────────────────────────────────────────────────
    // Image: either attach existing media OR finalize a presigned upload
    // ─────────────────────────────────────────────────────────────
    const {
      imageMediaId,
      uploadKey,
      uploadUrl,
      imageFileName,
      imageMimeType,
      imageAltText,
    } = dto;

    if (imageMediaId && uploadKey) {
      throw new BadRequestException(
        'Provide either imageMediaId OR uploadKey/uploadUrl, not both.',
      );
    }

    let finalMediaId: string | null = null;

    if (imageMediaId) {
      await this.assertMediaBelongsToCompanyAndStore({
        companyId,
        storeId: dto.storeId,
        mediaId: imageMediaId,
      });
      finalMediaId = imageMediaId;
    } else if (uploadKey) {
      if (!uploadUrl || !imageFileName || !imageMimeType) {
        throw new BadRequestException(
          'uploadKey requires uploadUrl, imageFileName, imageMimeType',
        );
      }

      const finalized = await this.mediaService.finalizeMediaUpload({
        companyId,
        storeId: dto.storeId,
        key: uploadKey,
        url: uploadUrl,
        fileName: imageFileName,
        mimeType: imageMimeType,
        folder: 'categories',
        tag: slug,
        altText: imageAltText ?? `${dto.name} category image`,
      });

      finalMediaId = finalized.id;
    }

    const created = await this.db.transaction(async (tx) => {
      const [category] = await tx
        .insert(categories)
        .values({
          companyId,
          storeId: dto.storeId,
          name: dto.name,
          slug,
          description: dto.description ?? null,
          afterContentHtml: dto.afterContentHtml ?? null,
          metaTitle: dto.metaTitle ?? null,
          metaDescription: dto.metaDescription ?? null,
          parentId: dto.parentId ?? null,
          isActive: dto.isActive ?? true,
        })
        .returning()
        .execute();

      if (finalMediaId) {
        const [updated] = await tx
          .update(categories)
          .set({
            imageMediaId: finalMediaId as any,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(categories.companyId, companyId),
              eq(categories.id, category.id),
            ),
          )
          .returning()
          .execute();

        return updated ?? category;
      }

      return category;
    });

    await this.cache.bumpCompanyVersion(companyId);

    // ✅ AUDIT (unchanged behavior)
    if (user && ip) {
      await this.audit.logAction({
        action: 'create',
        entity: 'category',
        entityId: created.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Created category',
        changes: {
          companyId,
          storeId: created.storeId,
          name: created.name,
          slug: created.slug,
          parentId: created.parentId,
          imageMediaId: (created as any).imageMediaId ?? null,
        },
      });
    }

    return created;
  }

  // ----------------- Update -----------------
  async updateCategory(
    companyId: string,
    categoryId: string,
    dto: UpdateCategoryInput,
    user?: User,
    ip?: string,
  ) {
    const existing = await this.findCategoryByIdOrThrow(companyId, categoryId);

    if (!existing.storeId) {
      throw new BadRequestException('Category storeId is missing');
    }

    if (dto.parentId !== undefined) {
      await this.assertParentValid(companyId, dto.parentId, categoryId);
    }

    const slug =
      dto.slug !== undefined
        ? slugify(dto.slug || existing.slug)
        : existing.slug;

    if (dto.slug !== undefined && slug !== existing.slug) {
      const conflict = await this.db.query.categories.findFirst({
        where: (c, { and, eq, isNull }) =>
          and(
            eq(c.companyId, companyId),
            eq(c.storeId, existing.storeId!),
            eq(c.slug, slug),
            isNull(c.deletedAt),
          ),
        columns: { id: true },
      });

      if (conflict && conflict.id !== categoryId) {
        throw new BadRequestException('Category slug must be unique');
      }
    }

    const {
      imageMediaId,
      uploadKey,
      uploadUrl,
      imageFileName,
      imageMimeType,
      imageAltText,
      removeImage,
    } = dto;

    if (imageMediaId && uploadKey) {
      throw new BadRequestException(
        'Provide either imageMediaId OR uploadKey/uploadUrl, not both.',
      );
    }

    const updated = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(categories)
        .set({
          name: dto.name ?? existing.name,
          slug,
          description: dto.description ?? existing.description,
          afterContentHtml:
            dto.afterContentHtml !== undefined
              ? dto.afterContentHtml
              : existing.afterContentHtml,
          metaTitle:
            dto.metaTitle !== undefined ? dto.metaTitle : existing.metaTitle,
          metaDescription:
            dto.metaDescription !== undefined
              ? dto.metaDescription
              : existing.metaDescription,
          parentId:
            dto.parentId === undefined ? existing.parentId : dto.parentId,
          isActive:
            dto.isActive === undefined ? existing.isActive : dto.isActive,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(categories.companyId, companyId),
            eq(categories.id, categoryId),
          ),
        )
        .returning()
        .execute();

      if (!row) throw new NotFoundException('Category not found');

      if (removeImage === true) {
        const [row2] = await tx
          .update(categories)
          .set({ imageMediaId: null as any, updatedAt: new Date() })
          .where(
            and(
              eq(categories.companyId, companyId),
              eq(categories.id, categoryId),
            ),
          )
          .returning()
          .execute();
        return row2 ?? row;
      }

      if (imageMediaId) {
        await this.assertMediaBelongsToCompanyAndStore({
          companyId,
          storeId: existing.storeId!,
          mediaId: imageMediaId,
        });

        const [row2] = await tx
          .update(categories)
          .set({ imageMediaId: imageMediaId as any, updatedAt: new Date() })
          .where(
            and(
              eq(categories.companyId, companyId),
              eq(categories.id, categoryId),
            ),
          )
          .returning()
          .execute();

        return row2 ?? row;
      }

      if (uploadKey) {
        if (!uploadUrl || !imageFileName || !imageMimeType) {
          throw new BadRequestException(
            'uploadKey requires uploadUrl, imageFileName, imageMimeType',
          );
        }

        const finalized = await this.mediaService.finalizeMediaUpload({
          companyId,
          storeId: existing.storeId!,
          key: uploadKey,
          url: uploadUrl,
          fileName: imageFileName,
          mimeType: imageMimeType,
          folder: 'categories',
          tag: slug,
          altText: imageAltText ?? `${row.name} category image`,
        });

        const [row2] = await tx
          .update(categories)
          .set({ imageMediaId: finalized.id as any, updatedAt: new Date() })
          .where(
            and(
              eq(categories.companyId, companyId),
              eq(categories.id, categoryId),
            ),
          )
          .returning()
          .execute();

        return row2 ?? row;
      }

      return row;
    });

    await this.cache.bumpCompanyVersion(companyId);

    // ✅ AUDIT (unchanged behavior)
    if (user && ip) {
      await this.audit.logAction({
        action: 'update',
        entity: 'category',
        entityId: updated.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Updated category',
        changes: { before: existing, after: updated },
      });
    }

    return updated;
  }
  // ----------------- Delete -----------------

  async deleteCategory(
    companyId: string,
    categoryId: string,
    user?: User,
    ip?: string,
  ) {
    const existing = await this.findCategoryByIdOrThrow(companyId, categoryId);

    // Prevent delete if it has children
    const children = await this.db
      .select({ id: categories.id })
      .from(categories)
      .where(
        and(
          eq(categories.companyId, companyId),
          eq(categories.parentId, categoryId),
          isNull(categories.deletedAt),
        ),
      )
      .limit(1)
      .execute();

    if (children.length > 0) {
      throw new BadRequestException(
        'Cannot delete category: it has child categories. Delete or reassign children first.',
      );
    }

    const [deleted] = await this.db
      .delete(categories)
      .where(
        and(eq(categories.companyId, companyId), eq(categories.id, categoryId)),
      )
      .returning()
      .execute();

    if (!deleted) throw new NotFoundException('Category not found');

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.audit.logAction({
        action: 'delete',
        entity: 'category',
        entityId: categoryId,
        userId: user.id,
        ipAddress: ip,
        details: 'Deleted category',
        changes: {
          companyId,
          storeId: existing.storeId,
          name: existing.name,
          slug: existing.slug,
        },
      });
    }

    return { success: true };
  }

  // ----------------- Product ↔ Categories mapping -----------------

  async getProductCategories(companyId: string, productId: string) {
    await this.assertProductBelongsToCompany(companyId, productId);

    return this.cache.getOrSetVersioned(
      companyId,
      ['catalog', 'product', productId, 'categories'],
      async () => {
        return this.db
          .select()
          .from(productCategories)
          .where(
            and(
              eq(productCategories.companyId, companyId),
              eq(productCategories.productId, productId),
            ),
          )
          .execute();
      },
    );
  }

  async assignCategoriesToProduct(
    companyId: string,
    productId: string,
    dto: AssignCategoriesInput,
    user?: User,
    ip?: string,
  ) {
    await this.assertProductBelongsToCompany(companyId, productId);

    const uniqueCategoryIds = Array.from(new Set(dto.categoryIds ?? []));
    await this.assertCategoriesBelongToCompany(companyId, uniqueCategoryIds);

    await this.db
      .delete(productCategories)
      .where(
        and(
          eq(productCategories.companyId, companyId),
          eq(productCategories.productId, productId),
        ),
      )
      .execute();

    let inserted: (typeof productCategories.$inferSelect)[] = [];
    if (uniqueCategoryIds.length) {
      inserted = await this.db
        .insert(productCategories)
        .values(
          uniqueCategoryIds.map((categoryId) => ({
            companyId,
            productId,
            categoryId,
          })),
        )
        .returning()
        .execute();
    }

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.audit.logAction({
        action: 'update',
        entity: 'product_categories',
        entityId: productId,
        userId: user.id,
        ipAddress: ip,
        details: 'Updated categories assigned to product',
        changes: {
          companyId,
          productId,
          categoryIds: uniqueCategoryIds,
        },
      });
    }

    return inserted;
  }

  // in CategoriesService (or CategoryProductsService if you split mapping)
  async syncSalesCategoryForProduct(params: {
    companyId: string;
    productId: string;
    storeId?: string;
    salesSlug?: string;
    salesName?: string;
  }) {
    const companyId = params.companyId;
    const productId = params.productId;
    const salesSlug = (params.salesSlug ?? 'sale').trim() || 'sale';
    const salesName = (params.salesName ?? 'Sale').trim() || 'Sale';

    // 0) ensure product exists + get storeId
    const product = await this.db.query.products.findFirst({
      where: and(eq(products.companyId, companyId), eq(products.id, productId)),
      columns: { id: true, storeId: true },
    });

    if (!product) throw new BadRequestException('Product not found');

    const storeId = params.storeId ?? product.storeId;
    if (!storeId) {
      throw new BadRequestException(
        'storeId is required to sync sales category',
      );
    }

    // 1) ✅ reliable "hasSale" check using Drizzle schema columns
    const hasSaleRow = await this.db
      .select({ one: sql<number>`1` })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.companyId, companyId),
          eq(productVariants.productId, productId),
          isNull(productVariants.deletedAt),
          sql`${productVariants.salePrice} IS NOT NULL`,
          sql`${productVariants.salePrice} > 0`,
        ),
      )
      .limit(1)
      .execute();

    const shouldBeOnSale = hasSaleRow.length > 0;

    // 2) find/create Sales category
    let salesCategory = await this.db.query.categories.findFirst({
      where: (c, { and, eq, isNull }) =>
        and(
          eq(c.companyId, companyId),
          eq(c.storeId, storeId),
          eq(c.slug, salesSlug),
          isNull(c.deletedAt),
        ),
      columns: { id: true },
    });

    if (!salesCategory) {
      const [created] = await this.db
        .insert(categories)
        .values({
          companyId,
          storeId,
          name: salesName,
          slug: salesSlug,
          isActive: true,
          description: null,
          parentId: null,
        })
        .returning({ id: categories.id })
        .execute();

      salesCategory = created;
    }

    // 3) is product already assigned?
    const link = await this.db.query.productCategories.findFirst({
      where: (pc, { and, eq }) =>
        and(
          eq(pc.companyId, companyId),
          eq(pc.productId, productId),
          eq(pc.categoryId, salesCategory!.id),
        ),
      columns: { categoryId: true },
    });

    let changed = false;

    // 4) add/remove mapping
    if (shouldBeOnSale) {
      if (!link) {
        await this.db.insert(productCategories).values({
          companyId,
          productId,
          categoryId: salesCategory.id,
        });
        changed = true;
      }
    } else {
      if (link) {
        await this.db
          .delete(productCategories)
          .where(
            and(
              eq(productCategories.companyId, companyId),
              eq(productCategories.productId, productId),
              eq(productCategories.categoryId, salesCategory.id),
            ),
          )
          .execute();
        changed = true;
      }
    }

    if (changed) {
      await this.cache.bumpCompanyVersion(companyId);
    }

    return { salesCategoryId: salesCategory.id, shouldBeOnSale, changed };
  }
}
