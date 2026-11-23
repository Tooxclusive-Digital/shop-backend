import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  desc,
  eq,
  inArray,
  isNull,
  lt,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companyRolePermissions,
  notifications,
  permissions,
  users,
  userStoreAccess,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { CreateNotificationInput } from '../input/create-notification.type';
import { PushSenderService } from '../push/push-sender.service';
import { categoryForType } from '../preferences/notification-categories';
import {
  AUDIENCE_PERMISSIONS,
  hiddenTypes,
  permissionForType,
} from '../audience/notification-audience';
import { RealtimeNotificationsService } from '../realtime/realtime-notifications.service';

@Injectable()
export class NotificationsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly push: PushSenderService,
    private readonly realtime: RealtimeNotificationsService,
  ) {}

  // ── Create ──────────────────────────────────────────────────────────────

  async create(input: CreateNotificationInput) {
    const [created] = await this.db
      .insert(notifications)
      .values({
        id: defaultId(),
        companyId: input.companyId,
        storeId: input.storeId ?? null,
        userId: input.userId ?? null,
        type: input.type,
        title: input.title,
        body: input.body ?? null,
        data: input.data ?? null,
        channel: input.channel ?? 'in_app',
      })
      .returning();

    // bump so list + unread count refetch on next request
    await this.cache.bumpCompanyVersion(input.companyId);

    // Live delivery for the admin web bell — rides alongside every
    // notification regardless of `channel`, since it's a UI freshness
    // signal (in-app row already exists), not an alternate delivery
    // channel like push. Fire-and-forget: never blocks or fails the
    // business operation that triggered this (see RealtimeNotificationsService).
    void this.realtime.emit({
      companyId: input.companyId,
      storeId: input.storeId ?? null,
      event: {
        id: created.id,
        type: input.type,
        title: input.title,
        body: input.body ?? null,
        data: input.data ?? null,
        createdAt: created.createdAt.toISOString(),
        // Everyone on the store's channel receives the event, so the
        // client toasts only when it's addressed to them, or company-wide
        // and their role can see it (notification-audience.ts).
        userId: input.userId ?? null,
        permission: input.userId ? null : permissionForType(input.type),
      },
    });

    // Push rides along the same call every notification already goes
    // through. Deliberately not awaited: the in-app row above is the
    // source of truth, and a slow or failing Expo call must not delay
    // (or fail) the business operation that triggered this.
    const channel = input.channel ?? 'in_app';
    if (channel === 'push' || channel === 'both') {
      void this.push.send({
        companyId: input.companyId,
        userId: input.userId ?? null,
        storeId: input.storeId ?? null,
        type: input.type,
        title: input.title,
        body: input.body ?? null,
        // Carries the entity ids through to the app so tapping the
        // notification can deep-link straight to the order/quote.
        data: { ...(input.data ?? {}), type: input.type },
        // People who've turned push off for this kind of notification
        // still see it in-app; it just doesn't buzz their phone.
        category: categoryForType(input.type),
      });
    }

    return created;
  }

  // ── Who sees what ────────────────────────────────────────────────────────

  /**
   * The stores a person has access to and the company-wide types their
   * role can't see (notification-audience.ts). Looked up on every read,
   * since changing someone's stores or role doesn't bump the company's
   * cache version; `key` puts them in the cache key instead.
   */
  private async audienceOf(userId: string) {
    const [storeRows, permissionRows] = await Promise.all([
      this.db
        .select({ storeId: userStoreAccess.storeId })
        .from(userStoreAccess)
        .where(
          and(
            eq(userStoreAccess.userId, userId),
            // Taking a store away keeps the row, switched off.
            eq(userStoreAccess.isActive, true),
          ),
        )
        .execute(),
      this.db
        .select({ key: permissions.key })
        .from(users)
        .innerJoin(
          companyRolePermissions,
          eq(companyRolePermissions.companyRoleId, users.companyRoleId),
        )
        .innerJoin(
          permissions,
          eq(permissions.id, companyRolePermissions.permissionId),
        )
        .where(
          and(
            eq(users.id, userId),
            inArray(permissions.key, AUDIENCE_PERMISSIONS),
          ),
        )
        .execute(),
    ]);

    const storeIds = storeRows.map((r) => r.storeId).sort();
    const hidden = hiddenTypes(new Set(permissionRows.map((r) => r.key)));
    const key = createHash('sha256')
      .update(`${storeIds.join(',')}|${hidden.join(',')}`)
      .digest('hex')
      .slice(0, 16);
    return { storeIds, hidden, key };
  }

  /** For the live channel of one store (Pusher auth). */
  async hasStoreAccess(userId: string, storeId: string): Promise<boolean> {
    if (!/^[0-9a-f-]{36}$/i.test(storeId)) return false;
    const rows = await this.db
      .select({ id: userStoreAccess.id })
      .from(userStoreAccess)
      .where(
        and(
          eq(userStoreAccess.userId, userId),
          eq(userStoreAccess.storeId, storeId),
          eq(userStoreAccess.isActive, true),
        ),
      )
      .limit(1)
      .execute();
    return rows.length > 0;
  }

  /** Addressed to this person, or company-wide for a store they have
   *  access to (or no store) and a kind their role can see. */
  private visibleTo(
    userId: string,
    audience: { storeIds: string[]; hidden: string[] },
  ) {
    return or(
      eq(notifications.userId, userId),
      and(
        isNull(notifications.userId),
        or(
          isNull(notifications.storeId),
          audience.storeIds.length
            ? inArray(notifications.storeId, audience.storeIds)
            : undefined,
        ),
        audience.hidden.length
          ? notInArray(notifications.type, audience.hidden)
          : undefined,
      ),
    );
  }

  /**
   * The store the person is working in: its notifications and those that
   * belong to no store (a wallet payout, a message to them alone). Without
   * a store, every store they can see, as the app still asks. Tyler,
   * 2026-11-23: in Greysteed the bell kept showing what was going on in
   * Serene.
   */
  private inStore(storeId: string | undefined) {
    return storeId
      ? or(isNull(notifications.storeId), eq(notifications.storeId, storeId))
      : undefined;
  }

  // ── List ─────────────────────────────────────────────────────────────────

  async list(params: {
    companyId: string;
    userId: string;
    storeId?: string;
    limit?: number;
    offset?: number;
  }) {
    const { companyId, userId, storeId, limit = 20, offset = 0 } = params;
    const audience = await this.audienceOf(userId);

    return this.cache.getOrSetVersioned(
      companyId,
      [
        'notifications',
        'list',
        `user:${userId}`,
        `audience:${audience.key}`,
        `store:${storeId ?? 'all'}`,
        `limit:${limit}`,
        `offset:${offset}`,
      ],
      async () => {
        return this.db
          .select()
          .from(notifications)
          .where(
            and(
              eq(notifications.companyId, companyId),
              this.visibleTo(userId, audience),
              this.inStore(storeId),
            ),
          )
          .orderBy(desc(notifications.createdAt))
          .limit(limit)
          .offset(offset)
          .execute();
      },
    );
  }

  // ── Unread count ─────────────────────────────────────────────────────────

  async unreadCount(params: {
    companyId: string;
    userId: string;
    storeId?: string;
  }) {
    const { companyId, userId, storeId } = params;
    const audience = await this.audienceOf(userId);

    return this.cache.getOrSetVersioned(
      companyId,
      [
        'notifications',
        'unread-count',
        `user:${userId}`,
        `audience:${audience.key}`,
        `store:${storeId ?? 'all'}`,
      ],
      async () => {
        const [result] = await this.db
          .select({ count: sql<number>`count(*)` })
          .from(notifications)
          .where(
            and(
              eq(notifications.companyId, companyId),
              this.visibleTo(userId, audience),
              this.inStore(storeId),
              isNull(notifications.readAt),
            ),
          )
          .execute();

        return { count: Number(result?.count ?? 0) };
      },
    );
  }

  // ── Mark one as read ──────────────────────────────────────────────────────

  async markAsRead(params: { notificationId: string; companyId: string }) {
    const [updated] = await this.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(notifications.id, params.notificationId),
          eq(notifications.companyId, params.companyId),
          isNull(notifications.readAt),
        ),
      )
      .returning();

    await this.cache.bumpCompanyVersion(params.companyId);

    return updated;
  }

  // ── Mark all as read ──────────────────────────────────────────────────────

  async markAllAsRead(params: {
    companyId: string;
    userId: string;
    storeId?: string;
  }) {
    const { companyId, userId, storeId } = params;
    // Only what this person can see: read state is shared, so marking
    // another store's notifications would clear them for its own staff.
    const audience = await this.audienceOf(userId);

    await this.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(notifications.companyId, companyId),
          this.visibleTo(userId, audience),
          // "Mark all as read" in one store leaves the others' unread.
          this.inStore(storeId),
          isNull(notifications.readAt),
        ),
      )
      .execute();

    await this.cache.bumpCompanyVersion(companyId);

    return { success: true };
  }

  // ── Delete old notifications (cleanup) ───────────────────────────────────

  async deleteOlderThan(days: number) {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days);

    await this.db
      .delete(notifications)
      .where(lt(notifications.createdAt, cutoff))
      .execute();
  }
}
