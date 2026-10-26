import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import {
  platformPosts,
  platformPostCategoryEnum,
  platformPostFeedback,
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
 * What an unfiltered `list` returns.
 *
 * The mobile app and admin dashboard read this endpoint for their Tips &
 * Updates carousels, where the audience has already signed up: how-tos on this
 * platform are largely editorial ("How to position your business in Lagos") and
 * belong on the marketing site, not in a logged-in merchant's dashboard.
 * Product documentation reaches merchants through the help centre instead.
 *
 * Landing's /learn asks for `how_to` explicitly, so it is unaffected.
 */
const IN_PRODUCT_CATEGORIES: PlatformPostCategory[] = [
  'feature_update',
  'testimonial',
];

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
const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
  '&rsquo;': "'",
  '&lsquo;': "'",
  '&ldquo;': '"',
  '&rdquo;': '"',
  '&mdash;': '—',
  '&ndash;': '–',
  '&rarr;': '→',
};

/** An article body's HTML as plain text, for searching. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, (e) => ENTITIES[e.toLowerCase()] ?? ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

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
      // 'in-product' rather than 'all': the unfiltered result is no longer
      // every category, and reusing the old label would serve how-tos from
      // entries cached before this changed.
      `platform-posts:list:${opts?.category ?? 'in-product'}:${page}:${limit}`,
      async () => {
        const whereClause = opts?.category
          ? and(PUBLISHED_WHERE, eq(platformPosts.category, opts.category))
          : and(
              PUBLISHED_WHERE,
              inArray(platformPosts.category, IN_PRODUCT_CATEGORIES),
            );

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

  /**
   * Every published, sectioned how-to, for landing's /help index.
   *
   * Returns the whole set in one call rather than paginating: the help centre
   * renders all sections with their article counts on one page, and its search
   * filters client-side, so a page-by-page API would just be reassembled by
   * the caller. Bodies are omitted — the index only needs what it lists, and
   * sending every article's HTML would dwarf the rest of the payload.
   *
   * Unsectioned how-tos are excluded rather than bucketed into a catch-all:
   * an article nobody has placed yet is not ready to be browsed.
   */
  async helpIndex() {
    return this.cache.getOrSetCache(
      'platform-posts:help-index',
      async () =>
        this.db
          .select({
            id: platformPosts.id,
            title: platformPosts.title,
            slug: platformPosts.slug,
            excerpt: platformPosts.excerpt,
            helpSection: platformPosts.helpSection,
            helpOrder: platformPosts.helpOrder,
            helpGroup: platformPosts.helpGroup,
            publishedAt: platformPosts.publishedAt,
            updatedAt: platformPosts.updatedAt,
          })
          .from(platformPosts)
          .where(
            and(
              PUBLISHED_WHERE,
              eq(platformPosts.category, 'how_to'),
              sql`${platformPosts.helpSection} IS NOT NULL`,
            ),
          )
          .orderBy(
            platformPosts.helpSection,
            platformPosts.helpOrder,
            desc(platformPosts.publishedAt),
          )
          .execute(),
      { ttlSeconds: CACHE_TTL_SECONDS },
    );
  }

  /**
   * The help index with each article's text, for the help centre's search.
   * Server-to-server only (the support site searches on its own server and
   * sends the browser just the matches), so the bodies never reach a reader
   * who didn't search. Text is the body with its markup stripped; headings
   * are listed separately because a match there is worth more.
   */
  async helpSearchIndex() {
    return this.cache.getOrSetCache(
      'platform-posts:help-search-index',
      async () => {
        const rows = await this.db
          .select({
            id: platformPosts.id,
            title: platformPosts.title,
            slug: platformPosts.slug,
            excerpt: platformPosts.excerpt,
            helpSection: platformPosts.helpSection,
            helpGroup: platformPosts.helpGroup,
            body: platformPosts.body,
          })
          .from(platformPosts)
          .where(
            and(
              PUBLISHED_WHERE,
              eq(platformPosts.category, 'how_to'),
              sql`${platformPosts.helpSection} IS NOT NULL`,
            ),
          )
          .orderBy(platformPosts.helpSection, platformPosts.helpOrder)
          .execute();

        return rows.map(({ body, ...row }) => ({
          ...row,
          headings: [...body.matchAll(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/gi)].map(
            (m) => htmlToText(m[1]),
          ),
          text: htmlToText(body),
        }));
      },
      { ttlSeconds: CACHE_TTL_SECONDS },
    );
  }

  /**
   * Records a "Was this helpful?" answer. Only published help articles take
   * one, so the endpoint can't be used to write against drafts or other
   * kinds of post.
   */
  async recordHelpFeedback(postId: string, helpful: boolean) {
    const [post] = await this.db
      .select({ id: platformPosts.id })
      .from(platformPosts)
      .where(
        and(
          eq(platformPosts.id, postId),
          PUBLISHED_WHERE,
          eq(platformPosts.category, 'how_to'),
        ),
      )
      .limit(1)
      .execute();
    if (!post) throw new NotFoundException('Article not found');

    await this.db
      .insert(platformPostFeedback)
      .values({ postId, helpful })
      .execute();
    return { ok: true };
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
