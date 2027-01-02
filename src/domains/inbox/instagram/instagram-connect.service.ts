import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  agentSettings,
  messagingChannels,
  stores,
  users,
} from 'src/infrastructure/drizzle/schema';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { open, seal } from 'src/infrastructure/crypto/secret-box';
import type { User } from 'src/domains/iam/types/user.type';
import {
  InstagramChannelsService,
  sealToken,
  type MessagingChannel,
} from './instagram-channels.service';
import { InstagramGraph, type InstagramAccount } from './instagram-graph';
import { InstagramMediaService } from './instagram-media.service';
import { readState, signState } from './instagram-state';
import {
  canConnectHere,
  inInstagramPilot,
  metaApp,
  tokenKey,
} from './instagram.config';

const META_SIGN_IN = 'https://www.facebook.com/dialog/oauth';

/** A merchant who shared several accounts has this long to choose one. */
const CHOOSE_SECONDS = 10 * 60;

type Grant = {
  token: string;
  expiresAt: Date | null;
  businessId: string | null;
};

/** A sign-in waiting for the merchant to choose an account. */
type Choice = {
  companyId: string;
  storeId: string;
  userId: string;
  tokenEnc: string;
  expiresAt: string | null;
  businessId: string | null;
  accounts: InstagramAccount[];
};

export type InstagramConnected = {
  username: string | null;
  name: string | null;
  pictureUrl: string | null;
  status: string;
  connectedAt: Date;
  connectedBy: string | null;
};

/**
 * Connecting a store's Instagram account
 * (workspace/docs/social-inbox/instagram.md): the merchant signs in on
 * Meta's page and shares the account, Meta sends the browser back with a
 * code, and the admin hands the code to us.
 *
 * The admin does that last step, signed in, rather than Meta's redirect on
 * its own. Otherwise a link made for one company's store, opened by
 * someone else, would connect that person's Instagram to it.
 */
@Injectable()
export class InstagramConnectService {
  private readonly logger = new Logger(InstagramConnectService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly channels: InstagramChannelsService,
    private readonly graph: InstagramGraph,
    private readonly media: InstagramMediaService,
    private readonly cache: CacheService,
    private readonly audit: AuditLogService,
  ) {}

  /** Whether the store can connect Instagram, and what's connected. */
  async status(
    companyId: string,
    storeId: string,
  ): Promise<{ available: boolean; account: InstagramConnected | null }> {
    const channel = await this.channels.forStore(companyId, storeId);
    return {
      available: canConnectHere() && inInstagramPilot(companyId),
      account: channel ? await this.shown(channel) : null,
    };
  }

  /** Meta's sign-in page, for this store. */
  async connectUrl(user: User, storeId: string): Promise<string> {
    this.mayConnect(user.companyId);
    await this.store(user.companyId, storeId);
    const app = metaApp();
    const url = new URL(META_SIGN_IN);
    url.searchParams.set('client_id', app.id);
    url.searchParams.set('config_id', app.configId);
    url.searchParams.set('redirect_uri', app.redirectUri);
    url.searchParams.set('response_type', 'code');
    // Makes Meta use the response type above over the configuration's own.
    // The login link on Meta's dashboard has it too.
    url.searchParams.set('override_default_response_type', 'true');
    // Asks which account every time, so someone signed in to another
    // Instagram account doesn't connect the wrong one.
    url.searchParams.set('prompt', 'login');
    url.searchParams.set(
      'state',
      signState(
        { companyId: user.companyId, storeId, userId: user.id },
        app.secret,
      ),
    );
    return url.toString();
  }

  /**
   * Back from Meta: swaps the code for a token and connects the account
   * they shared. With several, it returns them to choose from.
   */
  async complete(user: User, input: { code: string; state: string }) {
    this.mayConnect(user.companyId);
    const state = readState(input.state, metaApp().secret);
    if (
      !state ||
      state.companyId !== user.companyId ||
      state.userId !== user.id
    ) {
      throw new BadRequestException(
        'That sign-in has expired. Connect Instagram again.',
      );
    }

    const granted = await this.graph.exchangeCode(input.code).catch((err) => {
      this.logger.warn(`Instagram sign-in not accepted: ${err?.message}`);
      throw new BadRequestException(
        "Meta didn't accept the sign-in. Connect Instagram again.",
      );
    });
    const accounts = await this.graph.accounts(granted.token).catch((err) => {
      this.logger.warn(`Instagram accounts not listed: ${err?.message}`);
      throw new BadRequestException(
        "Meta didn't say which account you chose. Connect Instagram again.",
      );
    });
    if (!accounts.length) {
      throw new BadRequestException(
        "No Instagram account was shared with SalesCenta. Connect again and choose the account on Meta's page. It has to be a Business or Creator account.",
      );
    }
    const grant: Grant = {
      ...granted,
      // For support only; the account works without it.
      businessId: await this.graph.businessId(granted.token).catch(() => null),
    };
    if (accounts.length === 1) {
      return {
        status: 'connected' as const,
        account: await this.connect(user, state.storeId, grant, accounts[0]),
      };
    }

    const choice = randomBytes(24).toString('base64url');
    const waiting: Choice = {
      companyId: user.companyId,
      storeId: state.storeId,
      userId: user.id,
      tokenEnc: seal(grant.token, tokenKey(), choice),
      expiresAt: grant.expiresAt?.toISOString() ?? null,
      businessId: grant.businessId,
      accounts,
    };
    await this.cache.set(choiceKey(choice), waiting, {
      ttlSeconds: CHOOSE_SECONDS,
    });
    return { status: 'choose' as const, choice, accounts };
  }

  /** The account they chose, of several they shared. */
  async choose(user: User, input: { choice: string; accountId: string }) {
    this.mayConnect(user.companyId);
    const waiting = await this.cache.get<Choice>(choiceKey(input.choice));
    const account = waiting?.accounts.find((a) => a.id === input.accountId);
    if (
      !waiting ||
      !account ||
      waiting.companyId !== user.companyId ||
      waiting.userId !== user.id
    ) {
      throw new BadRequestException(
        'That sign-in has expired. Connect Instagram again.',
      );
    }
    const connected = await this.connect(
      user,
      waiting.storeId,
      {
        token: open(waiting.tokenEnc, tokenKey(), input.choice),
        expiresAt: waiting.expiresAt ? new Date(waiting.expiresAt) : null,
        businessId: waiting.businessId,
      },
      account,
    );
    await this.cache.del(choiceKey(input.choice));
    return { status: 'connected' as const, account: connected };
  }

  /**
   * Disconnects the store's account: no more DMs come in, and the token is
   * deleted. Its chats stay in Chats, to read. The agent is switched off
   * for Instagram too, so connecting again never starts it by itself.
   */
  async disconnect(user: User, storeId: string) {
    const channel = await this.channels.forStore(user.companyId, storeId);
    if (!channel) return { disconnected: false };
    await this.letGo(channel);
    await this.agentOff(channel);
    await this.audit.logAction({
      action: 'delete',
      entity: 'messaging_channel',
      entityId: channel.id,
      userId: user.id,
      companyId: user.companyId,
      details: `Disconnected Instagram ${nameOf(channel.username)}`,
    });
    return { disconnected: true };
  }

  private async connect(
    user: User,
    storeId: string,
    grant: Grant,
    account: InstagramAccount,
  ): Promise<InstagramConnected> {
    const { companyId } = user;
    await this.store(companyId, storeId);
    await this.freeFromOtherStore(companyId, storeId, account);

    try {
      await this.graph.subscribe(grant.token, account.id);
    } catch (err) {
      this.logger.warn(
        `Instagram account not subscribed: ${(err as Error).message}`,
      );
      throw new BadRequestException(
        "Instagram didn't let SalesCenta receive this account's messages. Connect again, and allow everything Meta's page asks for.",
      );
    }

    const details = await this.graph
      .account(grant.token, account.id)
      .catch(() => null);
    const picture = details?.profile_picture_url
      ? await this.media
          .copy(
            details.profile_picture_url,
            `companies/${companyId}/chats/accounts`,
          )
          .catch(() => null)
      : null;

    // A different account was connected: this one takes its place.
    const before = await this.channels.forStore(companyId, storeId);
    if (before && before.externalAccountId !== account.id) {
      await this.letGo(before);
    }

    const now = new Date();
    const values = {
      externalBusinessId: grant.businessId,
      username: details?.username ?? account.username,
      name: details?.name ?? null,
      pictureUrl: picture?.url ?? null,
      tokenEnc: sealToken(grant.token, account.id),
      tokenExpiresAt: grant.expiresAt,
      status: 'connected',
      connectedByUserId: user.id,
      connectedAt: now,
      updatedAt: now,
    };
    // The same account back in the same store keeps its chats.
    const [known] = await this.db
      .select({ id: messagingChannels.id })
      .from(messagingChannels)
      .where(
        and(
          eq(messagingChannels.companyId, companyId),
          eq(messagingChannels.storeId, storeId),
          eq(messagingChannels.kind, 'instagram'),
          eq(messagingChannels.externalAccountId, account.id),
        ),
      )
      .limit(1);
    const [channel] = known
      ? await this.db
          .update(messagingChannels)
          .set(values)
          .where(eq(messagingChannels.id, known.id))
          .returning()
      : await this.db
          .insert(messagingChannels)
          .values({
            companyId,
            storeId,
            kind: 'instagram',
            externalAccountId: account.id,
            ...values,
          })
          .returning();

    await this.audit.logAction({
      action: known ? 'update' : 'create',
      entity: 'messaging_channel',
      entityId: channel.id,
      userId: user.id,
      companyId,
      details: `Connected Instagram ${nameOf(channel.username)}`,
    });
    return this.shown(channel);
  }

  /**
   * An account belongs to one store. One that stopped working in another
   * store can move here, as signing in just proved it's theirs; one that
   * works there has to be disconnected first.
   */
  private async freeFromOtherStore(
    companyId: string,
    storeId: string,
    account: InstagramAccount,
  ) {
    const elsewhere = await this.channels.byAccount(account.id);
    if (!elsewhere || elsewhere.storeId === storeId) return;
    if (elsewhere.status !== 'connected') {
      await this.letGo(elsewhere, { unsubscribe: false });
      await this.agentOff(elsewhere);
      return;
    }
    const handle = nameOf(account.username);
    if (elsewhere.companyId !== companyId) {
      throw new ConflictException(
        `${handle} is connected to another SalesCenta account. Disconnect it there first.`,
      );
    }
    const other = await this.store(companyId, elsewhere.storeId).catch(
      () => null,
    );
    throw new ConflictException(
      `${handle} is connected to ${other?.name ?? 'another store'}. Disconnect it there first.`,
    );
  }

  private async letGo(
    channel: MessagingChannel,
    { unsubscribe = true }: { unsubscribe?: boolean } = {},
  ) {
    if (unsubscribe && channel.tokenEnc) {
      try {
        await this.graph.unsubscribe(
          this.channels.token(channel),
          channel.externalAccountId,
        );
      } catch (err) {
        // Meta may go on sending its messages; with no connected account
        // they're dropped.
        this.logger.warn(
          `Instagram account ${channel.id} not unsubscribed: ${(err as Error).message}`,
        );
      }
    }
    await this.db
      .update(messagingChannels)
      .set({
        status: 'disconnected',
        tokenEnc: null,
        tokenExpiresAt: null,
        updatedAt: new Date(),
      })
      .where(eq(messagingChannels.id, channel.id));
  }

  private async agentOff({ companyId, storeId }: MessagingChannel) {
    await this.db
      .update(agentSettings)
      .set({
        channels: sql`array_remove(${agentSettings.channels}, 'instagram')`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(agentSettings.companyId, companyId),
          eq(agentSettings.storeId, storeId),
        ),
      );
  }

  private mayConnect(companyId: string) {
    if (!canConnectHere() || !inInstagramPilot(companyId)) {
      throw new ForbiddenException("Instagram isn't available yet.");
    }
  }

  private async store(companyId: string, storeId: string) {
    const [row] = await this.db
      .select({ id: stores.id, name: stores.name })
      .from(stores)
      .where(
        and(
          eq(stores.id, storeId),
          eq(stores.companyId, companyId),
          isNull(stores.deletedAt),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Store not found');
    return row;
  }

  private async shown(channel: MessagingChannel): Promise<InstagramConnected> {
    const [by] = channel.connectedByUserId
      ? await this.db
          .select({ firstName: users.firstName, lastName: users.lastName })
          .from(users)
          .where(eq(users.id, channel.connectedByUserId))
          .limit(1)
      : [];
    return {
      username: channel.username,
      name: channel.name,
      pictureUrl: channel.pictureUrl,
      status: channel.status,
      connectedAt: channel.connectedAt,
      connectedBy:
        [by?.firstName, by?.lastName].filter(Boolean).join(' ').trim() || null,
    };
  }
}

const choiceKey = (choice: string) => `instagram:choice:${choice}`;
const nameOf = (username: string | null) =>
  username ? `@${username}` : 'This account';
