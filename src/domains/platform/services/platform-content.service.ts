import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import {
  platformPosts,
  platformPostCategoryEnum,
} from 'src/infrastructure/drizzle/schema';

type PlatformPostCategory =
  (typeof platformPostCategoryEnum.enumValues)[number];

const PUBLISHED_WHERE = and(
  eq(platformPosts.status, 'published'),
  sql`${platformPosts.publishedAt} IS NOT NULL`,
  sql`${platformPosts.publishedAt} <= now()`,
);

// Content changes rarely (occasional publishes from landing-app) and is
// mainly read by the mobile app, which doesn't need near-live freshness.
const CACHE_TTL_SECONDS = 60 * 60 * 24; // 24h

/**
 * Read-only: platform_posts are written directly by landing-app (its own
 * Drizzle connection + next-auth), never through this backend. This
 * service only ever serves published content to mobile and landing-app's
 * public blog page.
 *
 * Cached with a flat 24h TTL rather than CacheService's per-company
 * versioned helper — writes happen entirely outside this backend, so
 * there's no bump signal to invalidate on; the TTL alone bounds staleness.
 */
@Injectable()
export class PlatformContentService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
  ) {}

  async list(opts?: {
    page?: number;
    limit?: number;
    category?: PlatformPostCategory;
  }) {
    const page = Math.max(1, opts?.page ?? 1);
    const limit = Math.min(50, opts?.limit ?? 10);
    const offset = (page - 1) * limit;

    return this.cache.getOrSetCache(
      `platform-posts:list:${opts?.category ?? 'all'}:${page}:${limit}`,
      async () => {
        const whereClause = opts?.category
          ? and(PUBLISHED_WHERE, eq(platformPosts.category, opts.category))
          : PUBLISHED_WHERE;

        const [{ count }] = await this.db
          .select({ count: sql<number>`count(*)` })
          .from(platformPosts)
          .where(whereClause)
          .execute();

        const items = await this.db
          .select()
          .from(platformPosts)
          .where(whereClause)
          .orderBy(desc(platformPosts.publishedAt))
          .limit(limit)
          .offset(offset)
          .execute();

        return {
          items,
          page,
          limit,
          total: Number(count),
        };
      },
      { ttlSeconds: CACHE_TTL_SECONDS },
    );
  }

  async getBySlug(slug: string) {
    const post = await this.cache.getOrSetCache(
      `platform-posts:slug:${slug}`,
      async () =>
        this.db.query.platformPosts.findFirst({
          where: and(eq(platformPosts.slug, slug), PUBLISHED_WHERE),
          with: { author: { columns: { id: true, name: true } } },
        }),
      { ttlSeconds: CACHE_TTL_SECONDS },
    );

    if (!post) throw new NotFoundException('Post not found');
    return post;
  }
}
