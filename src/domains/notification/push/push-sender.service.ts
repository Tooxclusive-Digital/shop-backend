import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import Expo, { ExpoPushMessage, ExpoPushTicket } from 'expo-server-sdk';
import { PinoLogger } from 'nestjs-pino';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { deviceTokens, users } from 'src/infrastructure/drizzle/schema';

type SendParams = {
  companyId: string;
  /** null targets everyone in the company (matches notifications.userId). */
  userId?: string | null;
  title: string;
  body?: string | null;
  data?: Record<string, any> | null;
};

@Injectable()
export class PushSenderService {
  private readonly expo = new Expo();

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly logger: PinoLogger,
  ) {}

  /**
   * Fan a notification out to every registered device for the target
   * user (or the whole company when userId is null). Never throws —
   * push is best-effort and must not fail the business operation that
   * triggered it; the in-app notification row is the source of truth.
   */
  async send(params: SendParams): Promise<void> {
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
              )
            : and(
                eq(deviceTokens.companyId, params.companyId),
                eq(users.isActive, true),
              ),
        )
        .execute();

      const tokens = rows
        .map((r) => r.token)
        .filter((t) => Expo.isExpoPushToken(t));

      if (tokens.length === 0) return;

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
    } catch (err) {
      this.logger.warn({ err }, 'Push send failed');
    }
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
