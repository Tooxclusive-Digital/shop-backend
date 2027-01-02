import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, ne } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { messagingChannels } from 'src/infrastructure/drizzle/schema';
import { open, seal } from 'src/infrastructure/crypto/secret-box';
import { NotificationsService } from 'src/domains/notification/in-app/notifications.service';
import { tokenKey } from './instagram.config';

export type MessagingChannel = typeof messagingChannels.$inferSelect;

/** What an account's token is sealed to, so it only opens for that one. */
const context = (accountId: string) => `instagram:${accountId}`;

export const sealToken = (token: string, accountId: string) =>
  seal(token, tokenKey(), context(accountId));

/** The Instagram accounts stores have connected, and their tokens. */
@Injectable()
export class InstagramChannelsService {
  private readonly logger = new Logger(InstagramChannelsService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly notifications: NotificationsService,
  ) {}

  /** The store this account is connected to, if any. */
  async byAccount(accountId: string): Promise<MessagingChannel | null> {
    const [row] = await this.db
      .select()
      .from(messagingChannels)
      .where(
        and(
          eq(messagingChannels.kind, 'instagram'),
          eq(messagingChannels.externalAccountId, accountId),
          ne(messagingChannels.status, 'disconnected'),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  /** The store's account, if it has one connected. */
  async forStore(
    companyId: string,
    storeId: string,
  ): Promise<MessagingChannel | null> {
    const [row] = await this.db
      .select()
      .from(messagingChannels)
      .where(
        and(
          eq(messagingChannels.companyId, companyId),
          eq(messagingChannels.storeId, storeId),
          eq(messagingChannels.kind, 'instagram'),
          ne(messagingChannels.status, 'disconnected'),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async get(channelId: string): Promise<MessagingChannel | null> {
    const [row] = await this.db
      .select()
      .from(messagingChannels)
      .where(eq(messagingChannels.id, channelId))
      .limit(1);
    return row ?? null;
  }

  /**
   * The account's token. Throws when this server's key isn't the one it
   * was sealed with: a mistake in our set-up, never the merchant's, so the
   * account isn't marked as needing to reconnect.
   */
  token(channel: MessagingChannel): string {
    if (!channel.tokenEnc) throw new Error('The account has no token');
    return open(
      channel.tokenEnc,
      tokenKey(),
      context(channel.externalAccountId),
    );
  }

  /**
   * Meta stopped accepting the token: the merchant removed our app, or
   * moved the account to another portfolio. Only they can fix it, so the
   * people who can connect it are told, once.
   */
  async needsReconnect(channel: MessagingChannel) {
    const marked = await this.db
      .update(messagingChannels)
      .set({ status: 'needs_reconnect', updatedAt: new Date() })
      .where(
        and(
          eq(messagingChannels.id, channel.id),
          eq(messagingChannels.status, 'connected'),
          // Connected again since this token was read: it's the old one.
          eq(messagingChannels.tokenEnc, channel.tokenEnc ?? ''),
        ),
      )
      .returning({ id: messagingChannels.id });
    if (!marked.length) return;
    this.logger.warn(`Instagram account ${channel.id} needs reconnecting`);
    const handle = channel.username ? `@${channel.username}` : 'Your account';
    try {
      await this.notifications.create({
        companyId: channel.companyId,
        storeId: channel.storeId,
        userId: null,
        type: 'instagram_disconnected',
        title: 'Instagram needs connecting again',
        body: `${handle} stopped working with Chats, so replies aren't being sent. Connect it again in Settings.`,
        data: { channelId: channel.id },
        channel: 'in_app',
      });
    } catch (err) {
      this.logger.warn(
        `Couldn't tell the team Instagram is disconnected: ${(err as Error).message}`,
      );
    }
  }
}
