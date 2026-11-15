import { Inject, Injectable } from '@nestjs/common';
import { DemoPolicyService } from 'src/domains/demo/demo-policy.service';
import { isDemoRequest } from 'src/domains/demo/demo-context';
import { and, eq, inArray, sql } from 'drizzle-orm';
import Expo, { ExpoPushMessage, ExpoPushTicket } from 'expo-server-sdk';
import { PinoLogger } from 'nestjs-pino';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { deviceTokens, users } from 'src/infrastructure/drizzle/schema';
import type { NotificationCategory } from '../preferences/notification-categories';
import { permissionForType } from '../audience/notification-audience';

/** Leaves out the devices of people who've turned push off for a category. */
const pushNotOff = (category: NotificationCategory) =>
  sql`NOT EXISTS (
    SELECT 1 FROM user_notification_preferences p
    WHERE p.user_id = ${deviceTokens.userId}
      AND p.category = ${category}
      AND p.push = false
  )`;

/**
 * For a company-wide push: leaves out the devices of people without access
 * to the notification's store, or whose role can't see its kind
 * (notification-audience.ts).
 */
const inAudience = (storeId: string | null, permission: string | null) => [
  storeId
    ? sql`EXISTS (
        SELECT 1 FROM user_store_access usa
        WHERE usa.user_id = ${deviceTokens.userId}
          AND usa.store_id = ${storeId}
          AND usa.is_active = true
      )`
    : undefined,
  permission
    ? sql`EXISTS (
        SELECT 1 FROM company_role_permissions crp
        JOIN permissions perm ON perm.id = crp.permission_id
        WHERE crp.company_role_id = ${users.companyRoleId}
          AND perm.key = ${permission}
      )`
    : undefined,
];

type SendParams = {
  companyId: string;
  /** null targets everyone in the company who can see it (matches
   *  notifications.userId). */
  userId?: string | null;
  /** For a company-wide push, only people with access to this store. */
  storeId?: string | null;
  /** The notification's type; for a company-wide push, only people whose
   *  role can see that kind of thing. */
  type?: string | null;
  title: string;
  body?: string | null;
  data?: Record<string, any> | null;
  /** When set, people who've turned push off for it are skipped. */
  category?: NotificationCategory | null;
};

@Injectable()
export class PushSenderService {
  private readonly expo = new Expo();

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly logger: PinoLogger,
    private readonly demo: DemoPolicyService,
  ) {}

  /**
   * Fan a notification out to every registered device for the target
   * user, or, when userId is null, for everyone in the company with
   * access to its store whose role can see it. Never throws —
   * push is best-effort and must not fail the business operation that
   * triggered it; the in-app notification row is the source of truth.
   */
  async send(params: SendParams): Promise<void> {
    // The public demo sends no push notifications (docs/demo/plan.md).
    if (isDemoRequest() || (await this.demo.isPublicDemo(params.companyId))) {
      return;
    }
    try {
      const rows = await this.db
        .select({ token: deviceTokens.token })
        .from(deviceTokens)
        .innerJoin(users, eq(users.id, deviceTokens.userId))
        .where(
          params.userId
            ? and(
                eq(deviceTokens.companyId, params.companyId),
                eq(deviceTokens.userId, params.userId),
                eq(users.isActive, true),
                params.category ? pushNotOff(params.category) : undefined,
              )
            : and(
                eq(deviceTokens.companyId, params.companyId),
                eq(users.isActive, true),
                params.category ? pushNotOff(params.category) : undefined,
                ...inAudience(
                  params.storeId ?? null,
                  permissionForType(params.type),
                ),
              ),
        )
        .execute();

      await this.deliver(
        rows.map((r) => r.token),
        params,
      );
    } catch (err) {
      this.logger.warn({ err }, 'Push send failed');
    }
  }

  /**
   * Fan a notification out to EVERY registered device on the platform,
   * across all companies — for platform-wide announcements.
   *
   * Unlike send(), this is not tenant-scoped, so it deliberately takes no
   * companyId. Returns how many devices it addressed so the caller can
   * record reach at send time.
   *
   * Also unlike send(), a failure here is worth surfacing: an announcement
   * is an explicit, one-shot action a human just took, not a side effect of
   * a business operation that must not be blocked.
   */
  async broadcastAll(params: {
    title: string;
    body?: string | null;
    data?: Record<string, any> | null;
  }): Promise<{ recipientCount: number }> {
    const rows = await this.db
      .select({ token: deviceTokens.token })
      .from(deviceTokens)
      .innerJoin(users, eq(users.id, deviceTokens.userId))
      // Announcements are SalesCenta news: skip those who turned it off.
      .where(and(eq(users.isActive, true), pushNotOff('news')))
      .execute();

    const delivered = await this.deliver(
      rows.map((r) => r.token),
      params,
    );

    return { recipientCount: delivered };
  }

  /**
   * Shared Expo mechanics: validate tokens, chunk, send, prune the dead.
   * Both send() and broadcastAll() go through here so the token lifecycle
   * has one implementation — a second copy of the pruning logic is how
   * device_tokens ends up with two owners that drift.
   *
   * Returns the number of valid tokens it attempted.
   */
  private async deliver(
    rawTokens: string[],
    params: {
      title: string;
      body?: string | null;
      data?: Record<string, any> | null;
    },
  ): Promise<number> {
    const tokens = rawTokens.filter((t) => Expo.isExpoPushToken(t));
    if (tokens.length === 0) return 0;

    const messages: ExpoPushMessage[] = tokens.map((to) => ({
      to,
      sound: 'default',
      title: params.title,
      body: params.body ?? undefined,
      data: params.data ?? undefined,
    }));

    const tickets: ExpoPushTicket[] = [];
    for (const chunk of this.expo.chunkPushNotifications(messages)) {
      try {
        tickets.push(...(await this.expo.sendPushNotificationsAsync(chunk)));
      } catch (err) {
        this.logger.warn({ err }, 'Push chunk failed to send');
      }
    }

    await this.pruneInvalidTokens(tokens, tickets);
    return tokens.length;
  }

  /**
   * Expo reports permanently-dead tokens (app uninstalled, token
   * rotated) as DeviceNotRegistered. Dropping them keeps the table from
   * growing unbounded and stops us paying to send into the void.
   */
  private async pruneInvalidTokens(
    tokens: string[],
    tickets: ExpoPushTicket[],
  ): Promise<void> {
    const dead = tickets
      .map((ticket, i) =>
        ticket.status === 'error' &&
        ticket.details?.error === 'DeviceNotRegistered'
          ? tokens[i]
          : null,
      )
      .filter((t): t is string => t !== null);

    if (dead.length === 0) return;

    await this.db
      .delete(deviceTokens)
      .where(inArray(deviceTokens.token, dead))
      .execute();
  }
}
