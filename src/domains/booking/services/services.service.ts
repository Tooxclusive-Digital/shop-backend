import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  services,
  serviceImages,
  media,
  serviceCategories,
  stores,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import { User } from 'src/domains/iam/types/user.type';
import { CreateServiceInput } from '../input/create-service.type';
import { UpdateServiceInput } from '../input/update-service.type';
import { slugify } from 'src/domains/catalog/utils/slugify';

/** The cover and the photos after it. */
export const MAX_SERVICE_PHOTOS = 10;

@Injectable()
export class ServicesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly audit: AuditLogService,
    private readonly companySettings: CompanySettingsService,
  ) {}

  /**
   * Whether a store takes bookings. Read fresh, not cached: the storefront
   * shows services and takes bookings only for a store that does.
   */
  async storeTakesBookings(companyId: string, storeId: string) {
    const [row] = await this.db
      .select({ bookingsEnabled: stores.bookingsEnabled })
      .from(stores)
      .where(and(eq(stores.companyId, companyId), eq(stores.id, storeId)))
      .limit(1)
      .execute();
    return row?.bookingsEnabled === true;
  }

  // ----------------- Helpers -----------------

  async getStoreCurrency(storeId: string) {
    const store = await this.db.query.stores.findFirst({
      where: eq(stores.id, storeId),
      columns: { defaultCurrency: true },
    });
    return store?.defaultCurrency ?? 'USD';
  }

  async findByIdOrThrow(companyId: string, serviceId: string) {
    const row = await this.db.query.services.findFirst({
      where: and(
        eq(services.companyId, companyId),
        eq(services.id, serviceId),
        isNull(services.deletedAt),
      ),
    });

    if (!row) throw new NotFoundException('Service not found');
    return row;
  }

  private async assertCategoryBelongsToStore(
    companyId: string,
    storeId: string,
    categoryId: string,
  ) {
    const category = await this.db.query.serviceCategories.findFirst({
      where: and(
        eq(serviceCategories.companyId, companyId),
        eq(serviceCategories.storeId, storeId),
        eq(serviceCategories.id, categoryId),
        isNull(serviceCategories.deletedAt),
      ),
      columns: { id: true },
    });

    if (!category) {
      throw new BadRequestException('Invalid categoryId for this store');
    }
  }

  private async assertImageBelongsToCompanyAndStore(
    companyId: string,
    storeId: string,
    imageId: string,
  ) {
    const row = await this.db.query.media.findFirst({
      where: and(
        eq(media.id, imageId),
        eq(media.companyId, companyId),
        eq(media.storeId, storeId),
        isNull(media.deletedAt),
      ),
      columns: { id: true },
    });

    if (!row) throw new BadRequestException('Invalid imageId for this store');
  }

  /**
   * Each service's photos, in order: its cover (services.image_id), then
   * its other photos by position. A photo deleted from the media library
   * drops out; one that is also the cover isn't shown twice.
   */
  private async photosFor(
    rows: { id: string; imageId: string | null; imageUrl: string | null }[],
  ) {
    const ids = rows.map((r) => r.id);
    const extras = ids.length
      ? await this.db
          .select({
            serviceId: serviceImages.serviceId,
            id: media.id,
            url: media.url,
            alt: media.altText,
          })
          .from(serviceImages)
          .innerJoin(
            media,
            and(eq(media.id, serviceImages.mediaId), isNull(media.deletedAt)),
          )
          .where(inArray(serviceImages.serviceId, ids))
          .orderBy(asc(serviceImages.position))
          .execute()
      : [];

    const byService = new Map<
      string,
      { id: string; url: string; alt: string | null }[]
    >();
    for (const row of rows) {
      byService.set(
        row.id,
        row.imageId && row.imageUrl
          ? [{ id: row.imageId, url: row.imageUrl, alt: null }]
          : [],
      );
    }
    for (const e of extras) {
      const list = byService.get(e.serviceId);
      if (list && !list.some((p) => p.id === e.id)) {
        list.push({ id: e.id, url: e.url, alt: e.alt ?? null });
      }
    }
    return byService;
  }

  /** Photos in the order given, without repeats; each must be this store's. */
  private async checkPhotos(
    companyId: string,
    storeId: string,
    imageIds: string[],
  ) {
    const ids = [...new Set(imageIds.filter(Boolean))];
    if (ids.length > MAX_SERVICE_PHOTOS) {
      throw new BadRequestException(
        `A service can have up to ${MAX_SERVICE_PHOTOS} photos`,
      );
    }
    if (!ids.length) return ids;

    const found = await this.db
      .select({ id: media.id })
      .from(media)
      .where(
        and(
          inArray(media.id, ids),
          eq(media.companyId, companyId),
          eq(media.storeId, storeId),
          isNull(media.deletedAt),
        ),
      )
      .execute();
    if (found.length !== ids.length) {
      throw new BadRequestException('Invalid imageIds for this store');
    }
    return ids;
  }

  /** The service's photos after its cover, replacing what was there. */
  private async replaceExtraPhotos(
    companyId: string,
    serviceId: string,
    extraIds: string[],
  ) {
    await this.db.transaction(async (tx) => {
      await tx
        .delete(serviceImages)
        .where(
          and(
            eq(serviceImages.companyId, companyId),
            eq(serviceImages.serviceId, serviceId),
          ),
        )
        .execute();
      if (extraIds.length) {
        await tx
          .insert(serviceImages)
          .values(
            extraIds.map((mediaId, i) => ({
              companyId,
              serviceId,
              mediaId,
              position: i,
            })),
          )
          .execute();
      }
    });
  }

  private validatePricing(
    pricingType: string,
    priceMinor: number | null | undefined,
  ) {
    if (
      pricingType !== 'custom' &&
      (priceMinor === null || priceMinor === undefined)
    ) {
      throw new BadRequestException(
        'priceMinor is required unless pricingType is "custom"',
      );
    }
  }

  private validateDeposit(depositPercent: number | null | undefined) {
    if (
      depositPercent !== null &&
      depositPercent !== undefined &&
      (depositPercent < 0 || depositPercent > 100)
    ) {
      throw new BadRequestException('depositPercent must be between 0 and 100');
    }
  }

  // ----------------- Read -----------------

  async list(
    companyId: string,
    storeId: string,
    opts?: { categoryId?: string; activeOnly?: boolean },
  ) {
    return this.cache.getOrSetVersioned(
      companyId,
      [
        'booking',
        'services',
        storeId,
        opts?.categoryId ?? 'all',
        opts?.activeOnly ? 'active' : 'all',
      ],
      async () => {
        const clauses = [
          eq(services.companyId, companyId),
          eq(services.storeId, storeId),
          isNull(services.deletedAt),
        ];

        if (opts?.categoryId)
          clauses.push(eq(services.categoryId, opts.categoryId));
        if (opts?.activeOnly) clauses.push(eq(services.isActive, true));

        const [rows, currency] = await Promise.all([
          this.db
            .select({
              id: services.id,
              categoryId: services.categoryId,
              name: services.name,
              slug: services.slug,
              description: services.description,
              featuresHtml: services.featuresHtml,
              pricingType: services.pricingType,
              priceMinor: services.priceMinor,
              priceSuffix: services.priceSuffix,
              depositPercent: services.depositPercent,
              durationMinutes: services.durationMinutes,
              maxPartySize: services.maxPartySize,
              imageId: services.imageId,
              imageUrl: media.url,
              sortOrder: services.sortOrder,
              isActive: services.isActive,
              isBookableOnline: services.isBookableOnline,
            })
            .from(services)
            .leftJoin(
              media,
              and(eq(media.id, services.imageId), isNull(media.deletedAt)),
            )
            .where(and(...clauses))
            .orderBy(services.sortOrder, services.name)
            .execute(),
          this.getStoreCurrency(storeId),
        ]);

        const photos = await this.photosFor(rows);
        return rows.map((row) => ({
          ...row,
          images: photos.get(row.id) ?? [],
          currency,
        }));
      },
    );
  }

  async getById(companyId: string, serviceId: string) {
    // findByIdOrThrow returns the raw row (imageId only) — used internally
    // by update/delete where that's all that's needed. Admin reads (e.g.
    // the edit page) need imageUrl too, so this joins media directly
    // rather than making every internal caller pay for the join.
    const [row] = await this.db
      .select({
        id: services.id,
        storeId: services.storeId,
        categoryId: services.categoryId,
        name: services.name,
        slug: services.slug,
        description: services.description,
        featuresHtml: services.featuresHtml,
        pricingType: services.pricingType,
        priceMinor: services.priceMinor,
        priceSuffix: services.priceSuffix,
        depositPercent: services.depositPercent,
        durationMinutes: services.durationMinutes,
        bufferBeforeMinutes: services.bufferBeforeMinutes,
        bufferAfterMinutes: services.bufferAfterMinutes,
        minLeadTimeHours: services.minLeadTimeHours,
        maxAdvanceDays: services.maxAdvanceDays,
        maxPartySize: services.maxPartySize,
        imageId: services.imageId,
        imageUrl: media.url,
        sortOrder: services.sortOrder,
        isActive: services.isActive,
        isBookableOnline: services.isBookableOnline,
      })
      .from(services)
      .leftJoin(
        media,
        and(eq(media.id, services.imageId), isNull(media.deletedAt)),
      )
      .where(
        and(
          eq(services.companyId, companyId),
          eq(services.id, serviceId),
          isNull(services.deletedAt),
        ),
      )
      .execute();

    if (!row) throw new NotFoundException('Service not found');
    const [currency, photos] = await Promise.all([
      this.getStoreCurrency(row.storeId),
      this.photosFor([row]),
    ]);
    return { ...row, images: photos.get(row.id) ?? [], currency };
  }

  /**
   * One active service for the storefront, in the same shape as list():
   * with its cover's URL and every photo. getBySlug's raw row has neither,
   * so a service page could never show its photo.
   */
  async getStorefrontBySlug(companyId: string, storeId: string, slug: string) {
    const all = await this.list(companyId, storeId, { activeOnly: true });
    const service = all.find((s) => s.slug === slug);
    if (!service) throw new NotFoundException('Service not found');
    return service;
  }

  async getBySlug(companyId: string, storeId: string, slug: string) {
    const row = await this.db.query.services.findFirst({
      where: and(
        eq(services.companyId, companyId),
        eq(services.storeId, storeId),
        eq(services.slug, slug),
        isNull(services.deletedAt),
      ),
    });

    if (!row) throw new NotFoundException('Service not found');
    const currency = await this.getStoreCurrency(row.storeId);
    return { ...row, currency };
  }

  // ----------------- Create -----------------

  async create(
    companyId: string,
    dto: CreateServiceInput,
    user?: User,
    ip?: string,
  ) {
    if (dto.categoryId) {
      await this.assertCategoryBelongsToStore(
        companyId,
        dto.storeId,
        dto.categoryId,
      );
    }
    if (dto.imageId) {
      await this.assertImageBelongsToCompanyAndStore(
        companyId,
        dto.storeId,
        dto.imageId,
      );
    }
    // Every photo in order, the first being the cover.
    const photoIds =
      dto.imageIds === undefined
        ? undefined
        : await this.checkPhotos(companyId, dto.storeId, dto.imageIds);

    const pricingType = dto.pricingType ?? 'flat';
    this.validatePricing(pricingType, dto.priceMinor);
    this.validateDeposit(dto.depositPercent);

    const slug =
      dto.slug && dto.slug.trim().length > 0
        ? slugify(dto.slug)
        : slugify(dto.name);

    const existing = await this.db.query.services.findFirst({
      where: and(
        eq(services.storeId, dto.storeId),
        eq(services.slug, slug),
        isNull(services.deletedAt),
      ),
      columns: { id: true },
    });

    if (existing) throw new BadRequestException('Service slug must be unique');

    const [created] = await this.db
      .insert(services)
      .values({
        companyId,
        storeId: dto.storeId,
        categoryId: dto.categoryId ?? null,
        name: dto.name,
        slug,
        description: dto.description ?? null,
        featuresHtml: dto.featuresHtml ?? null,
        pricingType,
        priceMinor: dto.priceMinor ?? null,
        priceSuffix: dto.priceSuffix ?? null,
        depositPercent: dto.depositPercent ?? null,
        durationMinutes: dto.durationMinutes,
        bufferBeforeMinutes: dto.bufferBeforeMinutes ?? 0,
        bufferAfterMinutes: dto.bufferAfterMinutes ?? 0,
        minLeadTimeHours: dto.minLeadTimeHours ?? 24,
        maxAdvanceDays: dto.maxAdvanceDays ?? 180,
        maxPartySize: dto.maxPartySize ?? 1,
        imageId: photoIds ? (photoIds[0] ?? null) : (dto.imageId ?? null),
        sortOrder: dto.sortOrder ?? 0,
        isActive: dto.isActive ?? true,
        isBookableOnline: dto.isBookableOnline ?? true,
      })
      .returning()
      .execute();

    if (photoIds && photoIds.length > 1) {
      await this.replaceExtraPhotos(companyId, created.id, photoIds.slice(1));
    }

    await this.cache.bumpCompanyVersion(companyId);

    // The bookings-shaped counterpart to products_added — without this the
    // checklist step could never complete, since nothing else writes it.
    await this.companySettings.markOnboardingStep(
      companyId,
      'services_added_complete',
      true,
    );

    if (user && ip) {
      await this.audit.logAction({
        action: 'create',
        entity: 'service',
        entityId: created.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Created service',
        changes: { companyId, storeId: created.storeId, name: created.name },
      });
    }

    const currency = await this.getStoreCurrency(created.storeId);
    return { ...created, currency };
  }

  // ----------------- Update -----------------

  async update(
    companyId: string,
    serviceId: string,
    dto: UpdateServiceInput,
    user?: User,
    ip?: string,
  ) {
    const existing = await this.findByIdOrThrow(companyId, serviceId);

    if (dto.categoryId) {
      await this.assertCategoryBelongsToStore(
        companyId,
        existing.storeId,
        dto.categoryId,
      );
    }
    if (dto.imageId) {
      await this.assertImageBelongsToCompanyAndStore(
        companyId,
        existing.storeId,
        dto.imageId,
      );
    }
    // Every photo in order, the first being the cover. Left out (as the app
    // does), the photos after the cover stay as they are.
    const photoIds =
      dto.imageIds === undefined
        ? undefined
        : await this.checkPhotos(companyId, existing.storeId, dto.imageIds);

    const pricingType = dto.pricingType ?? existing.pricingType;
    const priceMinor =
      dto.priceMinor !== undefined ? dto.priceMinor : existing.priceMinor;
    this.validatePricing(pricingType, priceMinor);

    const depositPercent =
      dto.depositPercent !== undefined
        ? dto.depositPercent
        : existing.depositPercent;
    this.validateDeposit(depositPercent);

    const slug =
      dto.slug !== undefined
        ? slugify(dto.slug || existing.slug)
        : existing.slug;

    if (dto.slug !== undefined && slug !== existing.slug) {
      const conflict = await this.db.query.services.findFirst({
        where: and(
          eq(services.storeId, existing.storeId),
          eq(services.slug, slug),
          isNull(services.deletedAt),
        ),
        columns: { id: true },
      });

      if (conflict && conflict.id !== serviceId) {
        throw new BadRequestException('Service slug must be unique');
      }
    }

    const [updated] = await this.db
      .update(services)
      .set({
        categoryId:
          dto.categoryId === undefined ? existing.categoryId : dto.categoryId,
        name: dto.name ?? existing.name,
        slug,
        description:
          dto.description !== undefined
            ? dto.description
            : existing.description,
        featuresHtml:
          dto.featuresHtml !== undefined
            ? dto.featuresHtml
            : existing.featuresHtml,
        pricingType,
        priceMinor,
        priceSuffix:
          dto.priceSuffix !== undefined
            ? dto.priceSuffix
            : existing.priceSuffix,
        depositPercent,
        durationMinutes: dto.durationMinutes ?? existing.durationMinutes,
        bufferBeforeMinutes:
          dto.bufferBeforeMinutes ?? existing.bufferBeforeMinutes,
        bufferAfterMinutes:
          dto.bufferAfterMinutes ?? existing.bufferAfterMinutes,
        minLeadTimeHours: dto.minLeadTimeHours ?? existing.minLeadTimeHours,
        maxAdvanceDays: dto.maxAdvanceDays ?? existing.maxAdvanceDays,
        maxPartySize: dto.maxPartySize ?? existing.maxPartySize,
        imageId: photoIds
          ? (photoIds[0] ?? null)
          : dto.imageId === undefined
            ? existing.imageId
            : dto.imageId,
        sortOrder: dto.sortOrder ?? existing.sortOrder,
        isActive: dto.isActive === undefined ? existing.isActive : dto.isActive,
        isBookableOnline:
          dto.isBookableOnline === undefined
            ? existing.isBookableOnline
            : dto.isBookableOnline,
        updatedAt: new Date(),
      })
      .where(and(eq(services.companyId, companyId), eq(services.id, serviceId)))
      .returning()
      .execute();

    if (!updated) throw new NotFoundException('Service not found');

    if (photoIds) {
      await this.replaceExtraPhotos(companyId, serviceId, photoIds.slice(1));
    }

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.audit.logAction({
        action: 'update',
        entity: 'service',
        entityId: updated.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Updated service',
        changes: { before: existing, after: updated },
      });
    }

    const currency = await this.getStoreCurrency(updated.storeId);
    return { ...updated, currency };
  }

  // ----------------- Delete -----------------

  async delete(companyId: string, serviceId: string, user?: User, ip?: string) {
    const existing = await this.findByIdOrThrow(companyId, serviceId);

    const [deleted] = await this.db
      .update(services)
      .set({ deletedAt: new Date(), isActive: false })
      .where(and(eq(services.companyId, companyId), eq(services.id, serviceId)))
      .returning()
      .execute();

    if (!deleted) throw new NotFoundException('Service not found');

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.audit.logAction({
        action: 'delete',
        entity: 'service',
        entityId: serviceId,
        userId: user.id,
        ipAddress: ip,
        details: 'Deleted service',
        changes: { companyId, storeId: existing.storeId, name: existing.name },
      });
    }

    return { success: true };
  }
}
