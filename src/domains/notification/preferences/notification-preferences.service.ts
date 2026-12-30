import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  agentSettings,
  conversations,
  storeNotificationRecipients,
  stores,
  userNotificationPreferences,
  users,
} from 'src/infrastructure/drizzle/schema';
import {
  CATEGORY_META,
  NO_EMAIL,
  NO_PUSH,
  NOTIFICATION_CATEGORIES,
  NotificationCategory,
} from './notification-categories';

/**
 * Who gets which notification by email and push.
 *
 * - A person's own choices, per category. No row = on (SalesCenta news
 *   email follows the marketing consent given at signup), so nobody's
 *   email changes until they choose.
 * - A store's email list: the store's own address always, plus any team
 *   members or addresses the merchant adds. A team member on the list
 *   still has their own choices.
 */
@Injectable()
export class NotificationPreferencesService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  // ── A person's choices ──────────────────────────────────────────────

  /** `hide` leaves out categories for what the company doesn't use. */
  async getForUser(
    userId: string,
    opts: { hide?: NotificationCategory[] } = {},
  ) {
    const [user] = await this.db
      .select({ allowMarketingEmails: users.allowMarketingEmails })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)
      .execute();
    if (!user) throw new NotFoundException('User not found');

    const rows = await this.db
      .select()
      .from(userNotificationPreferences)
      .where(eq(userNotificationPreferences.userId, userId))
      .execute();
    const byCategory = new Map(rows.map((r) => [r.category, r]));

    const hidden = new Set(opts.hide ?? []);
    return NOTIFICATION_CATEGORIES.filter((c) => !hidden.has(c)).map(
      (category) => {
        const row = byCategory.get(category);
        return {
          category,
          ...CATEGORY_META[category],
          // Null where there's no email to choose (NO_EMAIL).
          email: NO_EMAIL.has(category)
            ? null
            : (row?.email ??
              (category === 'news' ? !!user.allowMarketingEmails : true)),
          // Null where there's no push to choose (NO_PUSH).
          push: NO_PUSH.has(category) ? null : (row?.push ?? true),
        };
      },
    );
  }

  /**
   * Whether the company has Chats: a sales agent set up in a store, or any
   * chat. The same rule shows the Chats row in the admin's sidebar.
   */
  async companyHasChats(companyId: string): Promise<boolean> {
    const [agent] = await this.db
      .select({ id: agentSettings.id })
      .from(agentSettings)
      .where(eq(agentSettings.companyId, companyId))
      .limit(1)
      .execute();
    if (agent) return true;
    const [chat] = await this.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.companyId, companyId))
      .limit(1)
      .execute();
    return !!chat;
  }

  async setForUser(
    user: { id: string; companyId: string },
    category: NotificationCategory,
    changes: { email?: boolean; push?: boolean },
  ) {
    const current = (await this.getForUser(user.id)).find(
      (c) => c.category === category,
    )!;
    const email = changes.email ?? current.email ?? true;
    const push = changes.push ?? current.push ?? true;

    await this.db
      .insert(userNotificationPreferences)
      .values({
        userId: user.id,
        companyId: user.companyId,
        category,
        email,
        push,
      })
      .onConflictDoUpdate({
        target: [
          userNotificationPreferences.userId,
          userNotificationPreferences.category,
        ],
        set: { email, push, updatedAt: new Date() },
      })
      .execute();

    return {
      ...current,
      email: NO_EMAIL.has(category) ? null : email,
      push: NO_PUSH.has(category) ? null : push,
    };
  }

  /** Of these users, the ones who have turned email off for a category. */
  async emailOffUserIds(
    userIds: string[],
    category: NotificationCategory,
  ): Promise<Set<string>> {
    if (!userIds.length) return new Set();
    const rows = await this.db
      .select({ userId: userNotificationPreferences.userId })
      .from(userNotificationPreferences)
      .where(
        and(
          inArray(userNotificationPreferences.userId, userIds),
          eq(userNotificationPreferences.category, category),
          eq(userNotificationPreferences.email, false),
        ),
      )
      .execute();
    return new Set(rows.map((r) => r.userId));
  }

  /**
   * Drops the people who've turned email off for this category. For
   * billing, if that would leave no owner, the first owner stays: a
   * company must never silence its own payment reminders.
   */
  async filterEmailRecipients<T extends { userId: string; isOwner?: boolean }>(
    recipients: T[],
    category: NotificationCategory,
  ): Promise<T[]> {
    const off = await this.emailOffUserIds(
      recipients.map((r) => r.userId),
      category,
    );
    const kept = recipients.filter((r) => !off.has(r.userId));

    if (category === 'billing' && !kept.some((r) => r.isOwner)) {
      const firstOwner = recipients.find((r) => r.isOwner);
      if (firstOwner) kept.unshift(firstOwner);
    }
    return kept;
  }

  // ── A store's email list ────────────────────────────────────────────

  /**
   * Where a store's emails go: its own address, and everyone on its list
   * who hasn't turned this category off (no category = everyone on it,
   * as for contact messages). Lower-cased and de-duplicated.
   */
  async storeEmailRecipients(
    storeId: string,
    category: NotificationCategory | null,
  ): Promise<string[]> {
    const [store] = await this.db
      .select({ storeEmail: stores.storeEmail })
      .from(stores)
      .where(eq(stores.id, storeId))
      .limit(1)
      .execute();

    const listed = await this.db
      .select({
        userId: storeNotificationRecipients.userId,
        extraEmail: storeNotificationRecipients.email,
        userEmail: users.email,
        userActive: users.isActive,
      })
      .from(storeNotificationRecipients)
      .leftJoin(users, eq(users.id, storeNotificationRecipients.userId))
      .where(eq(storeNotificationRecipients.storeId, storeId))
      .execute();

    const off = category
      ? await this.emailOffUserIds(
          listed.map((l) => l.userId).filter((id): id is string => !!id),
          category,
        )
      : new Set<string>();

    const emails = [
      store?.storeEmail,
      ...listed.map((l) =>
        l.userId
          ? l.userActive && !off.has(l.userId)
            ? l.userEmail
            : null
          : l.extraEmail,
      ),
    ]
      .map((e) => (e ?? '').trim().toLowerCase())
      .filter(Boolean);

    return Array.from(new Set(emails));
  }

  async listStoreRecipients(companyId: string, storeId: string) {
    await this.assertStore(companyId, storeId);
    return this.db
      .select({
        id: storeNotificationRecipients.id,
        userId: storeNotificationRecipients.userId,
        email: sql<string>`coalesce(${users.email}, ${storeNotificationRecipients.email})`,
        firstName: users.firstName,
        lastName: users.lastName,
      })
      .from(storeNotificationRecipients)
      .leftJoin(users, eq(users.id, storeNotificationRecipients.userId))
      .where(
        and(
          eq(storeNotificationRecipients.companyId, companyId),
          eq(storeNotificationRecipients.storeId, storeId),
        ),
      )
      .orderBy(storeNotificationRecipients.createdAt)
      .execute();
  }

  async addStoreRecipient(
    companyId: string,
    storeId: string,
    input: { userId?: string; email?: string },
  ) {
    await this.assertStore(companyId, storeId);

    if (!!input.userId === !!input.email) {
      throw new BadRequestException('Add either a team member or an email');
    }

    if (input.userId) {
      const [member] = await this.db
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.id, input.userId),
            eq(users.companyId, companyId),
            eq(users.isActive, true),
          ),
        )
        .limit(1)
        .execute();
      if (!member) throw new NotFoundException('Team member not found');
    }

    const email = input.email?.trim().toLowerCase() || null;

    const [row] = await this.db
      .insert(storeNotificationRecipients)
      .values({ companyId, storeId, userId: input.userId ?? null, email })
      .onConflictDoNothing()
      .returning({ id: storeNotificationRecipients.id })
      .execute();
    if (!row) throw new BadRequestException('Already on the list');
    return row;
  }

  async removeStoreRecipient(
    companyId: string,
    storeId: string,
    recipientId: string,
  ) {
    const deleted = await this.db
      .delete(storeNotificationRecipients)
      .where(
        and(
          eq(storeNotificationRecipients.id, recipientId),
          eq(storeNotificationRecipients.companyId, companyId),
          eq(storeNotificationRecipients.storeId, storeId),
        ),
      )
      .returning({ id: storeNotificationRecipients.id })
      .execute();
    if (!deleted.length) throw new NotFoundException('Recipient not found');
    return { id: recipientId };
  }

  private async assertStore(companyId: string, storeId: string) {
    const [store] = await this.db
      .select({ id: stores.id })
      .from(stores)
      .where(
        and(
          eq(stores.id, storeId),
          eq(stores.companyId, companyId),
          isNull(stores.deletedAt),
        ),
      )
      .limit(1)
      .execute();
    if (!store) throw new NotFoundException('Store not found');
  }
}
