import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  integer,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';
import { users } from '../iam/users.schema';
import { adminUsers } from '../platform-content/platform-content.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';

/**
 * Platform-wide announcements: one short message from the platform operator
 * to every merchant.
 *
 * Deliberately NOT a row per company, unlike `notifications`. That table is
 * operational and tenant-scoped ("your order was paid"), so a row per
 * recipient is right there. An announcement is the inverse — one message,
 * everyone — and fanning it out would write a row per company on every send
 * for no gain, since there is nothing per-company to store.
 *
 * Read state lives in announcement_reads instead, written only when someone
 * actually opens one.
 */
export const announcements = pgTable(
  'announcements',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    title: varchar('title', { length: 120 }).notNull(),
    body: text('body').notNull(),

    // The platform admin who sent it. `restrict` rather than `cascade`:
    // deleting an admin must not silently erase the announcements they sent,
    // which are part of what merchants have already received.
    sentBy: uuid('sent_by')
      .notNull()
      .references(() => adminUsers.id, { onDelete: 'restrict' }),

    // How many device tokens the push was addressed to. A record of reach at
    // send time — recomputing it later would give a different answer as
    // devices register and are pruned.
    recipientCount: integer('recipient_count').notNull().default(0),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [index('idx_announcements_created_at').on(table.createdAt)],
);

/**
 * Per-user read state. A missing row means unread, so nothing is written
 * until a merchant actually opens an announcement — the table stays
 * proportional to engagement rather than to merchants x announcements.
 */
export const announcementReads = pgTable(
  'announcement_reads',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    announcementId: uuid('announcement_id')
      .notNull()
      .references(() => announcements.id, { onDelete: 'cascade' }),

    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),

    readAt: timestamp('read_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    // One read per user per announcement — makes the mark-as-read write an
    // idempotent upsert rather than something that needs a prior check.
    uniqueIndex('uq_announcement_reads_announcement_user').on(
      table.announcementId,
      table.userId,
    ),
    index('idx_announcement_reads_user_id').on(table.userId),
  ],
);

export const announcementsRelations = relations(announcements, ({ many }) => ({
  reads: many(announcementReads),
}));

export const announcementReadsRelations = relations(
  announcementReads,
  ({ one }) => ({
    announcement: one(announcements, {
      fields: [announcementReads.announcementId],
      references: [announcements.id],
    }),
  }),
);
