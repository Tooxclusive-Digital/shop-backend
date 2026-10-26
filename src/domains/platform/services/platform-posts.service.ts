import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { desc, eq, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  platformPosts,
  platformPostFeedback,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import {
  CreatePlatformPostInput,
  UpdatePlatformPostInput,
} from '../input/platform-post.type';

function slugify(title: string): string {
  return title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

/**
 * Authoring side of platform posts. Reads for the mobile app and the public
 * blog live in PlatformContentService, which only ever serves published
 * content and caches it.
 *
 * These writes used to run in landing-app's server actions against its own
 * Drizzle connection, which meant platform_posts had two writers and the
 * backend could not see (or invalidate on) landing's changes. Landing now
 * calls the platform channel instead, so this is the only writer.
 */
/** Trimmed, or null when blank. */
function cleanGroup(group: string | null | undefined): string | null {
  const trimmed = group?.trim();
  return trimmed ? trimmed : null;
}

@Injectable()
export class PlatformPostsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
  ) {}

  /**
   * PlatformContentService caches reads for 24h with no bump signal, which was
   * survivable for a blog but not for a help centre — an edit to a wrong
   * instruction would stay wrong for a day. Writes are rare, so clearing the
   * affected keys directly is enough; the paginated `list` keys are left to
   * expire, since /help and the article page do not read them.
   */
  private async invalidate(slug?: string) {
    await this.cache.del('platform-posts:help-index');
    await this.cache.del('platform-posts:help-search-index');
    if (slug) await this.cache.del(`platform-posts:slug:${slug}`);
  }

  async list() {
    return this.db
      .select()
      .from(platformPosts)
      .orderBy(desc(platformPosts.createdAt))
      .execute();
  }

  async getById(id: string) {
    const post = await this.db.query.platformPosts.findFirst({
      where: eq(platformPosts.id, id),
    });
    if (!post) throw new NotFoundException('Post not found');
    return post;
  }

  async create(input: CreatePlatformPostInput) {
    if (!input.title?.trim() || !input.body?.trim()) {
      throw new BadRequestException('Title and body are required');
    }

    // The timestamp suffix keeps the slug unique without a retry loop — two
    // posts sharing a title are otherwise a unique-constraint violation on
    // platform_posts_slug_uq.
    const slug = `${slugify(input.title)}-${Date.now().toString(36)}`;

    const [created] = await this.db
      .insert(platformPosts)
      .values({
        title: input.title.trim(),
        slug,
        excerpt: input.excerpt ?? null,
        coverImageUrl: input.coverImageUrl ?? null,
        body: input.body,
        category: input.category,
        status: input.status,
        seoTitle: input.seoTitle ?? null,
        seoDescription: input.seoDescription ?? null,
        publishedAt: input.status === 'published' ? new Date() : null,
        // Only how-tos appear at /help, so a section set on any other category
        // is dropped rather than stored — it would never be read, and leaving
        // it would make a later category change silently resurface the post.
        helpSection:
          input.category === 'how_to' ? (input.helpSection ?? null) : null,
        helpOrder: input.helpOrder ?? 0,
        helpGroup:
          input.category === 'how_to' ? cleanGroup(input.helpGroup) : null,
        authorId: input.authorId,
      })
      .returning();

    await this.invalidate(created.slug);

    return created;
  }

  async update(id: string, input: UpdatePlatformPostInput) {
    if (!input.title?.trim() || !input.body?.trim()) {
      throw new BadRequestException('Title and body are required');
    }

    const existing = await this.getById(id);

    // publishedAt is stamped only on the draft -> published transition, never
    // refreshed on later edits, so "published on" stays the original date.
    const nowPublishing =
      input.status === 'published' && existing.status !== 'published';

    const [updated] = await this.db
      .update(platformPosts)
      .set({
        title: input.title.trim(),
        excerpt: input.excerpt ?? null,
        coverImageUrl: input.coverImageUrl ?? null,
        body: input.body,
        category: input.category,
        status: input.status,
        seoTitle: input.seoTitle ?? null,
        seoDescription: input.seoDescription ?? null,
        publishedAt: nowPublishing ? new Date() : existing.publishedAt,
        helpSection:
          input.category === 'how_to' ? (input.helpSection ?? null) : null,
        helpOrder: input.helpOrder ?? 0,
        // Unlike the other fields, a group left out of the request is kept:
        // scripted edits that send the post's older shape must not wipe it.
        helpGroup:
          input.category !== 'how_to'
            ? null
            : input.helpGroup === undefined
              ? existing.helpGroup
              : cleanGroup(input.helpGroup),
        updatedAt: new Date(),
      })
      .where(eq(platformPosts.id, id))
      .returning();

    await this.invalidate(updated.slug);

    return updated;
  }

  /** Yes and No answers per post, for the support admin's posts list. */
  async feedbackTotals() {
    return this.db
      .select({
        postId: platformPostFeedback.postId,
        yes: sql<number>`count(*) filter (where ${platformPostFeedback.helpful})::int`,
        no: sql<number>`count(*) filter (where not ${platformPostFeedback.helpful})::int`,
      })
      .from(platformPostFeedback)
      .groupBy(platformPostFeedback.postId)
      .execute();
  }

  async delete(id: string) {
    const existing = await this.getById(id);
    await this.db.delete(platformPosts).where(eq(platformPosts.id, id));
    await this.invalidate(existing.slug);
    return { success: true };
  }
}
