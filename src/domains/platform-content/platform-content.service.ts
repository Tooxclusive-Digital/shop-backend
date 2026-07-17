import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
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

/**
 * Read-only: platform_posts are written directly by landing-app (its own
 * Drizzle connection + next-auth), never through this backend. This
 * service only ever serves published content to mobile and landing-app's
 * public blog page.
 */
@Injectable()
export class PlatformContentService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  async list(opts?: {
    page?: number;
    limit?: number;
    category?: PlatformPostCategory;
  }) {
    const page = Math.max(1, opts?.page ?? 1);
    const limit = Math.min(50, opts?.limit ?? 10);
    const offset = (page - 1) * limit;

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
  }

  async getBySlug(slug: string) {
    const post = await this.db.query.platformPosts.findFirst({
      where: and(eq(platformPosts.slug, slug), PUBLISHED_WHERE),
      with: { author: { columns: { id: true, name: true } } },
    });

    if (!post) throw new NotFoundException('Post not found');
    return post;
  }
}
