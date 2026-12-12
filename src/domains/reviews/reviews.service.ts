// src/modules/catalog/services/reviews.service.ts
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, gt, ilike, or, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import {
  orders,
  productReviews,
  products,
  services,
} from 'src/infrastructure/drizzle/schema';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import { ReviewQueryInput } from './input/review-query.type';
import { UpdateReviewInput } from './input/update-review.type';
import { CreateStorefrontReviewInput } from './input/create-storefront-review.type';
import { StorefrontReviewQueryInput } from './input/storefront-review-query.type';

@Injectable()
export class ReviewsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly auditService: AuditLogService,
    private readonly companySettings: CompanySettingsService,
  ) {}

  /**
   * Reviews is a plugin, and can be switched off store by store: off, the
   * store's site neither shows nor takes them.
   */
  private reviewsOn(companyId: string, storeId: string) {
    return this.companySettings.isPluginOnForStore(
      companyId,
      'reviews',
      storeId,
    );
  }

  // ------------- helpers -------------
  private async assertProductBelongsToCompany(
    companyId: string,
    productId: string,
  ) {
    const product = await this.db.query.products.findFirst({
      where: and(eq(products.companyId, companyId), eq(products.id, productId)),
    });
    if (!product) throw new NotFoundException('Product not found');
    return product;
  }

  private async findReviewOrThrow(companyId: string, reviewId: string) {
    const row = await this.db.query.productReviews.findFirst({
      where: and(
        eq(productReviews.companyId, companyId),
        eq(productReviews.id, reviewId),
      ),
    });
    if (!row) throw new NotFoundException('Review not found');
    return row;
  }

  // ------------- list (admin) -------------
  /**
   * Product and service reviews together. A review's store is where it
   * was written; older ones without one fall back to the product's.
   */
  private adminFilters(
    companyId: string,
    q: { storeId?: string; search?: string; verified?: string },
  ) {
    const where: any[] = [
      eq(productReviews.companyId, companyId),
      sql`${productReviews.deletedAt} IS NULL`,
    ];
    const search = (q.search ?? '').trim();
    if (search) {
      const like = `%${search}%`;
      where.push(
        or(
          ilike(productReviews.authorName, like),
          ilike(productReviews.authorEmail, like),
          ilike(productReviews.review, like),
          ilike(products.name, like),
          ilike(services.name, like),
          ilike(orders.orderNumber, like),
        ),
      );
    }
    if (q.storeId) {
      where.push(
        sql`coalesce(${productReviews.storeId}, ${products.storeId}) = ${q.storeId}`,
      );
    }
    if (q.verified === 'true') where.push(eq(productReviews.verified, true));
    if (q.verified === 'false') where.push(eq(productReviews.verified, false));
    return where;
  }

  async listReviews(companyId: string, query: ReviewQueryInput) {
    const { productId, search, isApproved, storeId, verified } = query;
    const limit = Number(query.limit ?? 50) || 50;
    const offset = Number(query.offset ?? 0) || 0;

    const normalizedSearch = (search ?? '').trim();
    const approvedFilter =
      isApproved === 'true' ? true : isApproved === 'false' ? false : undefined;

    const cacheKey = [
      'reviews',
      'list',
      'product',
      productId ?? 'any',
      'store',
      storeId ?? 'any',
      'approved',
      approvedFilter === undefined ? 'any' : String(approvedFilter),
      'verified',
      verified ?? 'any',
      'search',
      normalizedSearch || 'none',
      'limit',
      String(limit),
      'offset',
      String(offset),
    ];

    return this.cache.getOrSetVersioned(companyId, cacheKey, async () => {
      const where = this.adminFilters(companyId, {
        storeId,
        search: normalizedSearch,
        verified,
      });
      if (productId) where.push(eq(productReviews.productId, productId));
      if (typeof approvedFilter === 'boolean')
        where.push(eq(productReviews.isApproved, approvedFilter));

      // count + items share the joins/filters but not results — parallel.
      const [[{ count }], rows] = await Promise.all([
        this.db
          .select({ count: sql<number>`count(*)` })
          .from(productReviews)
          .leftJoin(
            products,
            and(
              eq(products.id, productReviews.productId),
              eq(products.companyId, productReviews.companyId),
            ),
          )
          .leftJoin(
            services,
            and(
              eq(services.id, productReviews.serviceId),
              eq(services.companyId, productReviews.companyId),
            ),
          )
          .leftJoin(orders, eq(orders.id, productReviews.orderId))
          .where(and(...where))
          .execute(),
        this.db
          .select({
            review: productReviews,
            productName: products.name,
            productSlug: products.slug,
            serviceName: services.name,
            orderNumber: orders.orderNumber,
          })
          .from(productReviews)
          .leftJoin(
            products,
            and(
              eq(products.id, productReviews.productId),
              eq(products.companyId, productReviews.companyId),
            ),
          )
          .leftJoin(
            services,
            and(
              eq(services.id, productReviews.serviceId),
              eq(services.companyId, productReviews.companyId),
            ),
          )
          .leftJoin(orders, eq(orders.id, productReviews.orderId))
          .where(and(...where))
          .orderBy(desc(productReviews.createdAt))
          .limit(limit)
          .offset(offset)
          .execute(),
      ]);

      return {
        items: rows.map((r) => ({
          ...r.review,
          subjectType: r.review.serviceId ? 'service' : 'product',
          subjectName: r.serviceName ?? r.productName ?? null,
          productSlug: r.productSlug ?? null,
          orderNumber: r.orderNumber ?? null,
        })),
        total: Number(count) || 0,
        limit,
        offset,
      };
    });
  }

  /**
   * One aggregate for the admin tab badges (all / approved / pending) —
   * a single filtered-count query instead of three paginated list calls.
   */
  async statusCounts(
    companyId: string,
    query: { storeId?: string; search?: string; verified?: string } = {},
  ) {
    const normalizedSearch = (query.search ?? '').trim();

    const cacheKey = [
      'reviews',
      'status-counts',
      'store',
      query.storeId ?? 'any',
      'verified',
      query.verified ?? 'any',
      'search',
      normalizedSearch || 'none',
    ];

    return this.cache.getOrSetVersioned(companyId, cacheKey, async () => {
      const [row] = await this.db
        .select({
          all: sql<number>`count(*)`,
          approved: sql<number>`count(*) filter (where ${productReviews.isApproved} = true)`,
        })
        .from(productReviews)
        .leftJoin(
          products,
          and(
            eq(products.id, productReviews.productId),
            eq(products.companyId, productReviews.companyId),
          ),
        )
        .leftJoin(
          services,
          and(
            eq(services.id, productReviews.serviceId),
            eq(services.companyId, productReviews.companyId),
          ),
        )
        .leftJoin(orders, eq(orders.id, productReviews.orderId))
        .where(
          and(
            ...this.adminFilters(companyId, {
              storeId: query.storeId,
              search: normalizedSearch,
              verified: query.verified,
            }),
          ),
        )
        .execute();

      const all = Number(row?.all ?? 0);
      const approved = Number(row?.approved ?? 0);
      return { all, approved, pending: all - approved };
    });
  }

  // ------------- list by product (admin) -------------
  async listReviewsByProduct(
    companyId: string,
    productId: string,
    query?: { limit?: number; offset?: number },
  ) {
    await this.assertProductBelongsToCompany(companyId, productId);

    const limit = query?.limit ?? 50;
    const offset = query?.offset ?? 0;

    const cacheKey = [
      'reviews',
      'product',
      productId,
      'limit',
      String(limit),
      'offset',
      String(offset),
    ];

    return this.cache.getOrSetVersioned(companyId, cacheKey, async () => {
      const rows = await this.db
        .select({ review: productReviews })
        .from(productReviews)
        .where(
          and(
            eq(productReviews.companyId, companyId),
            eq(productReviews.productId, productId),
            eq(productReviews.isApproved, true),
            sql`${productReviews.deletedAt} IS NULL`,
          ),
        )
        .orderBy(desc(productReviews.createdAt))
        .limit(limit)
        .offset(offset)
        .execute();

      return rows.map((r) => r.review);
    });
  }

  // ------------- moderate/update (admin) -------------
  async updateReview(
    companyId: string,
    reviewId: string,
    dto: UpdateReviewInput,
    user?: User,
    ip?: string,
  ) {
    const existing = await this.findReviewOrThrow(companyId, reviewId);

    const nextIsApproved =
      dto.isApproved === undefined ? existing.isApproved : dto.isApproved;

    const now = new Date();

    const [updated] = await this.db
      .update(productReviews)
      .set({
        isApproved: nextIsApproved,
        approvedAt: nextIsApproved ? (existing.approvedAt ?? now) : null,

        rating: dto.rating ?? existing.rating,
        review: dto.review ?? existing.review,
        moderationNote: dto.moderationNote ?? existing.moderationNote,

        moderatedByUserId: user?.id ?? existing.moderatedByUserId,
        moderatedAt: now,

        updatedAt: now,
      })
      .where(
        and(
          eq(productReviews.companyId, companyId),
          eq(productReviews.id, reviewId),
        ),
      )
      .returning()
      .execute();

    if (!updated) throw new NotFoundException('Review not found');

    await this.cache.bumpCompanyVersion(companyId);

    if (user && ip) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'product_review',
        entityId: updated.id,
        userId: user.id,
        ipAddress: ip,
        details: 'Updated/moderated product review',
        changes: {
          companyId,
          reviewId: updated.id,
          productId: updated.productId,
          isApproved: updated.isApproved,
        },
      });
    }

    return updated;
  }

  // =====================================================================
  // STOREFRONT: the open "Write a review" form (no login)
  // =====================================================================
  /**
   * Anyone can send one, so it isn't verified and waits for the merchant
   * to approve it. Verified reviews come only through a review request.
   */
  async createStorefrontReview(
    companyId: string,
    storeId: string,
    productId: string,
    dto: CreateStorefrontReviewInput,
  ) {
    if (!(await this.reviewsOn(companyId, storeId))) {
      throw new NotFoundException('This store is not taking reviews.');
    }
    await this.assertProductBelongsToCompany(companyId, productId);

    const rating = Number(dto.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      throw new BadRequestException('Rating must be between 1 and 5.');
    }

    const reviewText = (dto.review ?? '').trim().slice(0, 2000);
    if (!reviewText) throw new BadRequestException('Write a review.');

    const authorName = (dto.name ?? '').trim().slice(0, 80);
    if (!authorName) throw new BadRequestException('Name is required.');

    const authorEmail = (dto.email ?? '').trim().toLowerCase();
    if (!authorEmail) throw new BadRequestException('Email is required.');

    // Limited by email, not IP: the storefront calls from its own server,
    // so every shopper shares one address.
    const [counts] = await this.db
      .select({
        recent: sql<number>`count(*)`,
        sameProduct: sql<number>`count(*) filter (where ${productReviews.productId} = ${productId})`,
      })
      .from(productReviews)
      .where(
        and(
          eq(productReviews.companyId, companyId),
          eq(productReviews.authorEmail, authorEmail),
          gt(productReviews.createdAt, sql`now() - interval '1 day'`),
        ),
      )
      .execute();
    if (Number(counts?.sameProduct ?? 0) > 0) {
      throw new BadRequestException(
        'You’ve already sent a review for this. The store will look at it soon.',
      );
    }
    if (Number(counts?.recent ?? 0) >= 5) {
      throw new HttpException(
        'You’ve sent a few reviews already today. Try again tomorrow.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const now = new Date();
    const [created] = await this.db
      .insert(productReviews)
      .values({
        companyId,
        storeId,
        productId,
        userId: null,
        authorName,
        authorEmail,
        rating,
        review: reviewText,
        verified: false,
        isApproved: false,
        approvedAt: null,
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .execute();

    await this.cache.bumpCompanyVersion(companyId);

    // The shopper only needs to know it was received.
    return { id: created.id, status: 'pending' as const };
  }

  // =====================================================================
  // STOREFRONT: approved reviews of a product or a service
  // =====================================================================
  async listStorefrontReviewsByProduct(
    companyId: string,
    storeId: string,
    productId: string,
    query: StorefrontReviewQueryInput,
  ) {
    if (!(await this.reviewsOn(companyId, storeId))) return [];
    await this.assertProductBelongsToCompany(companyId, productId);
    return this.listStorefront(companyId, { productId }, query);
  }

  async listStorefrontReviewsByService(
    companyId: string,
    storeId: string,
    serviceId: string,
    query: StorefrontReviewQueryInput,
  ) {
    if (!(await this.reviewsOn(companyId, storeId))) return [];
    const service = await this.db.query.services.findFirst({
      where: and(eq(services.companyId, companyId), eq(services.id, serviceId)),
      columns: { id: true },
    });
    if (!service) throw new NotFoundException('Service not found');
    return this.listStorefront(companyId, { serviceId }, query);
  }

  private async listStorefront(
    companyId: string,
    subject: { productId?: string; serviceId?: string },
    query: StorefrontReviewQueryInput,
  ) {
    const limit = Math.min(Number(query.limit ?? 50) || 50, 100);
    const offset = Number(query.offset ?? 0) || 0;

    const cacheKey = [
      'storefront',
      'reviews',
      subject.serviceId ? 'service' : 'product',
      (subject.serviceId ?? subject.productId)!,
      'limit',
      String(limit),
      'offset',
      String(offset),
    ];

    return this.cache.getOrSetVersioned(companyId, cacheKey, async () => {
      const rows = await this.db
        .select({ review: productReviews })
        .from(productReviews)
        .where(
          and(
            eq(productReviews.companyId, companyId),
            subject.serviceId
              ? eq(productReviews.serviceId, subject.serviceId)
              : eq(productReviews.productId, subject.productId!),
            eq(productReviews.isApproved, true),
            sql`${productReviews.deletedAt} IS NULL`,
          ),
        )
        .orderBy(desc(productReviews.createdAt))
        .limit(limit)
        .offset(offset)
        .execute();

      // Public: never the reviewer's email.
      return rows.map(({ review }) => ({
        id: review.id,
        product_id: review.productId,
        service_id: review.serviceId,
        reviewer: review.authorName,
        verified: review.verified,
        rating: review.rating,
        review: review.review,
        date_created: review.createdAt,
      }));
    });
  }
}
