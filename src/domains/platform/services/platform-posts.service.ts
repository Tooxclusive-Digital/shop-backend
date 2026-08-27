import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { desc, eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { platformPosts } from 'src/infrastructure/drizzle/schema';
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
@Injectable()
export class PlatformPostsService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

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
        authorId: input.authorId,
      })
      .returning();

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
        updatedAt: new Date(),
      })
      .where(eq(platformPosts.id, id))
      .returning();

    return updated;
  }

  async delete(id: string) {
    await this.getById(id);
    await this.db.delete(platformPosts).where(eq(platformPosts.id, id));
    return { success: true };
  }
}
