import { Inject, Injectable, Logger } from '@nestjs/common';
import { desc, eq, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  announcements,
  announcementReads,
  deviceTokens,
  users,
} from 'src/infrastructure/drizzle/schema';
import { PushSenderService } from 'src/domains/notification/push/push-sender.service';

export type CreateAnnouncementInput = {
  title: string;
  body: string;
  sentBy: string;
};

/**
 * Platform-wide announcements — short messages pushed to every merchant.
 *
 * Sending is immediate and irreversible: there is no scheduling, no
 * targeting, and no unsend. The row is written BEFORE the push so a
 * delivered notification always has a record behind it; a push that fails
 * afterwards leaves an announcement with recipientCount 0, which is
 * recoverable, whereas a push with no row is not.
 */
@Injectable()
export class AnnouncementsService {
  private readonly logger = new Logger(AnnouncementsService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly push: PushSenderService,
  ) {}

  /**
   * How many devices an announcement would currently reach. Shown in the
   * admin UI before sending, since the send itself cannot be undone.
   */
  async recipientCount(): Promise<{ count: number }> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)` })
      .from(deviceTokens)
      .innerJoin(users, eq(users.id, deviceTokens.userId))
      .where(eq(users.isActive, true))
      .execute();

    return { count: Number(row?.count ?? 0) };
  }

  async list() {
    return this.db
      .select()
      .from(announcements)
      .orderBy(desc(announcements.createdAt))
      .limit(100)
      .execute();
  }

  async send(input: CreateAnnouncementInput) {
    const [created] = await this.db
      .insert(announcements)
      .values({
        title: input.title.trim(),
        body: input.body.trim(),
        sentBy: input.sentBy,
      })
      .returning();

    const { recipientCount } = await this.push.broadcastAll({
      title: created.title,
      body: created.body,
      // Lets the app route a tap to the announcement rather than the
      // generic notifications list.
      data: { type: 'announcement', announcementId: created.id },
    });

    const [updated] = await this.db
      .update(announcements)
      .set({ recipientCount })
      .where(eq(announcements.id, created.id))
      .returning();

    this.logger.log(
      `Announcement ${created.id} sent to ${recipientCount} device(s)`,
    );

    return updated;
  }

  /**
   * Announcements for one merchant user, each flagged with whether they have
   * read it. Every announcement goes to everyone, so this is the full list
   * left-joined against that user's reads.
   */
  async listForUser(userId: string) {
    const rows = await this.db
      .select({
        id: announcements.id,
        title: announcements.title,
        body: announcements.body,
        createdAt: announcements.createdAt,
        readAt: announcementReads.readAt,
      })
      .from(announcements)
      .leftJoin(
        announcementReads,
        sql`${announcementReads.announcementId} = ${announcements.id}
            and ${announcementReads.userId} = ${userId}`,
      )
      .orderBy(desc(announcements.createdAt))
      .limit(50)
      .execute();

    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      body: r.body,
      createdAt: r.createdAt,
      read: r.readAt !== null,
    }));
  }

  async markAsRead(announcementId: string, userId: string) {
    // Idempotent: a repeated tap must not error, and the first read time is
    // the one worth keeping.
    await this.db
      .insert(announcementReads)
      .values({ announcementId, userId })
      .onConflictDoNothing()
      .execute();

    return { success: true };
  }

  async unreadCount(userId: string): Promise<{ count: number }> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)` })
      .from(announcements)
      .leftJoin(
        announcementReads,
        sql`${announcementReads.announcementId} = ${announcements.id}
            and ${announcementReads.userId} = ${userId}`,
      )
      .where(sql`${announcementReads.id} is null`)
      .execute();

    return { count: Number(row?.count ?? 0) };
  }
}
