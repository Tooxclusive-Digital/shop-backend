import {
  pgTable,
  pgEnum,
  uuid,
  varchar,
  text,
  integer,
  timestamp,
  uniqueIndex,
  index,
  boolean,
} from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';
import { defaultId } from '../../id';

/**
 * Platform-owned content: how-tos, feature updates, testimonials about
 * the SaaS product itself — distinct from `blogPosts`, which is a
 * merchant's own per-store blog. Written by admin_users via landing-app
 * (its own Drizzle connection + next-auth), read-only from this backend.
 */

export const platformPostStatusEnum = pgEnum('platform_post_status', [
  'draft',
  'published',
]);

export const platformPostCategoryEnum = pgEnum('platform_post_category', [
  'how_to',
  'feature_update',
  'testimonial',
]);

/**
 * Help-centre grouping for `how_to` posts, shown at /help. Deliberately a
 * flat list rather than a category->folder->article tree: at this article
 * count the extra level is navigation the reader has to walk without
 * getting anything back. Ordered here as the sections should render.
 *
 * Named after the merchant's job ("Payments & payouts"), not after the
 * admin's route tree — people search for the task they are stuck on.
 */
export const platformPostHelpSectionEnum = pgEnum(
  'platform_post_help_section',
  [
    'getting_started',
    'account',
    'store_setup',
    'products_inventory',
    'orders_sales',
    'payments_payouts',
    'bookings',
    'marketing_discounts',
    'analytics_reports',
    'team_permissions',
    'settings_integrations',
  ],
);

/**
 * What a support-app user can reach. owner: everything, including business
 * metrics, demo-store wipes and other admins' roles. support: merchants,
 * support access and announcements. content: help-centre posts only.
 * Enforced by the support app, which is the only caller of the platform
 * channel; the backend checks it again for role changes.
 */
export const adminRoleEnum = pgEnum('admin_role', [
  'owner',
  'support',
  'content',
]);

export const adminUsers = pgTable(
  'admin_users',
  {
    id: uuid('id').defaultRandom().primaryKey(),

    email: varchar('email', { length: 255 }).notNull(),
    passwordHash: varchar('password_hash', { length: 255 }).notNull(),
    name: varchar('name', { length: 160 }).notNull(),
    // Least access by default, so an admin added by hand sees posts only
    // until an owner says otherwise.
    role: adminRoleEnum('role').notNull().default('content'),

    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex('admin_users_email_uq').on(t.email)],
);

export const platformPosts = pgTable(
  'platform_posts',
  {
    id: uuid('id').defaultRandom().primaryKey(),

    title: varchar('title', { length: 220 }).notNull(),
    slug: varchar('slug', { length: 240 }).notNull(),

    excerpt: varchar('excerpt', { length: 400 }),
    coverImageUrl: text('cover_image_url'),

    // markdown or html
    body: text('body').notNull(),

    category: platformPostCategoryEnum('category').notNull(),
    status: platformPostStatusEnum('status').notNull().default('draft'),
    publishedAt: timestamp('published_at', { withTimezone: true }),

    // Help centre placement. Nullable because only `how_to` posts appear at
    // /help — a feature_update or testimonial has no section, and a how-to
    // left unsectioned is simply not surfaced there yet (it still renders at
    // /blog/[slug]), which keeps this migration safe on existing rows.
    helpSection: platformPostHelpSectionEnum('help_section'),
    // Manual ordering within a section; ties fall back to publishedAt, so
    // leaving every article at 0 still yields newest-first.
    helpOrder: integer('help_order').notNull().default(0),
    // Optional sub-heading within a section ("Orders", "Till"), so a long
    // section reads as a few short lists. Articles without one are listed
    // first, under no heading.
    helpGroup: varchar('help_group', { length: 80 }),

    // lightweight SEO, mirrors blogPosts
    seoTitle: varchar('seo_title', { length: 70 }),
    seoDescription: varchar('seo_description', { length: 160 }),

    authorId: uuid('author_id')
      .notNull()
      .references(() => adminUsers.id, { onDelete: 'restrict' }),

    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('platform_posts_slug_uq').on(t.slug),
    index('platform_posts_status_published_idx').on(t.status, t.publishedAt),
    index('platform_posts_category_idx').on(t.category, t.publishedAt),
    index('platform_posts_help_section_idx').on(t.helpSection, t.helpOrder),
    index('platform_posts_author_idx').on(t.authorId),
  ],
);

export const adminUsersRelations = relations(adminUsers, ({ many }) => ({
  posts: many(platformPosts),
}));

export const platformPostsRelations = relations(platformPosts, ({ one }) => ({
  author: one(adminUsers, {
    fields: [platformPosts.authorId],
    references: [adminUsers.id],
  }),
}));

/**
 * One "Was this helpful?" answer on a help article. Anonymous: no reader id
 * is stored, so this measures articles, not people. Throttled at the
 * endpoint rather than deduplicated here.
 */
export const platformPostFeedback = pgTable(
  'platform_post_feedback',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),
    postId: uuid('post_id')
      .notNull()
      .references(() => platformPosts.id, { onDelete: 'cascade' }),
    helpful: boolean('helpful').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index('platform_post_feedback_post_idx').on(t.postId, t.createdAt)],
);
