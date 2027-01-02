import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { OnEvent } from '@nestjs/event-emitter';
import { Queue } from 'bullmq';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { notifications, stores } from 'src/infrastructure/drizzle/schema';
import type { DomainEventPayloads } from 'src/infrastructure/events/domain-events';
import { NotificationsService } from 'src/domains/notification/in-app/notifications.service';
import { NotificationPreferencesService } from 'src/domains/notification/preferences/notification-preferences.service';
import { ChatWaitingEmailService } from 'src/domains/notification/email/services/chat-waiting.service';
import { AgentSettingsService } from 'src/domains/agent/services/agent-settings.service';
import { AgentLiveService } from 'src/domains/agent/services/agent-live.service';
import type {
  AgentChannel,
  AgentSettings,
} from 'src/domains/agent/input/agent-settings.type';
import { ConversationsService, contactLabel } from '../conversations.service';
import { messageText } from '../attachments';
import { canReply } from '../reply-window';

export const CHAT_ALERTS_QUEUE = 'chatAlertsQueue';

/** How long a handed-over chat waits before the email and the agent's
 *  holding message (Tyler, 2026-11-19: "follow your recommendations"). */
export const QUIET_WAIT_MS = 5 * 60_000;

/** A customer typing in bursts in a taken chat gets its person one alert. */
export const REPLY_ALERT_GAP_MS = 10 * 60_000;

/** The last messages the email shows. */
const EMAIL_MESSAGES = 4;

type Thread = Awaited<ReturnType<ConversationsService['thread']>>;

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

/** "the Ivory Lane team" for "the team"; anything else as written. */
export function ownerOf(
  agent: Pick<AgentSettings, 'ownerReference'> | null,
  storeName: string,
) {
  const ref = agent?.ownerReference?.trim();
  return !ref || ref.toLowerCase() === 'the team'
    ? `the ${storeName} team`
    : ref;
}

/**
 * The agent's reason for the team, with its name for "It": "It couldn't
 * tell which size fits 6x7." reads "Temi couldn't tell which size fits
 * 6x7."
 */
export function reasonInWords(reason: string | null, agentName: string) {
  const r = (reason ?? '').trim();
  if (!r) return `${agentName} passed the chat to you.`;
  return r.replace(/^It\b/, agentName);
}

/**
 * What the agent tells a customer still waiting after a few minutes. Fixed
 * words, so it costs no credits: a person is needed (a refund, an order),
 * or the shop is answering what the agent couldn't.
 */
export function holdingMessage(
  kind: string | null,
  owner: string,
  formal: boolean,
) {
  const sorry = formal ? 'Thank you for your patience.' : 'Sorry for the wait.';
  if (kind === 'cant_answer') {
    return `${sorry} I've asked ${owner}, and they'll reply here as soon as they can.`;
  }
  const who = owner.charAt(0).toUpperCase() + owner.slice(1);
  return `${sorry} ${who} has your message and will reply here. If it's about an order, the order number (and a photo if something's wrong) will help them.`;
}

/**
 * Tells the team when a customer is waiting for them in Chats
 * (workspace/docs/temi/handover-alerts.md):
 * - at a handover, the bell and its live toast for everyone who can see
 *   the store's Chats;
 * - five minutes on, if nobody has replied, an email to the store's list,
 *   and the agent tells the customer the team will reply;
 * - in a chat someone has taken, the bell for that person when the
 *   customer writes.
 * There's no push: the app has no Chats (Tyler, 2026-11-19). Never in the
 * way of the chat itself: a failure is logged, not thrown.
 */
@Injectable()
export class ChatAlertsService {
  private readonly logger = new Logger(ChatAlertsService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly conversations: ConversationsService,
    private readonly notifications: NotificationsService,
    private readonly preferences: NotificationPreferencesService,
    private readonly email: ChatWaitingEmailService,
    private readonly settings: AgentSettingsService,
    private readonly live: AgentLiveService,
    @InjectQueue(CHAT_ALERTS_QUEUE) private readonly queue: Queue,
  ) {}

  @OnEvent('chat.handed_over', { async: true })
  async handedOver(e: DomainEventPayloads['chat.handed_over']) {
    await this.safely('chat.handed_over', async () => {
      const thread = await this.conversations.thread(
        e.companyId,
        e.conversationId,
      );
      const chat = thread.conversation;
      if (!chat.handedOverAt) return;
      const agent = await this.settings.get(e.companyId, e.storeId);
      const agentName = agent?.name || 'The assistant';
      const said = lastSaid(thread);
      const reason = reasonInWords(chat.handoverReason, agentName);
      await this.notifications.create({
        companyId: e.companyId,
        storeId: e.storeId,
        userId: null,
        type: 'chat_needs_you',
        title: `${whoIs(thread)} needs you`,
        body: said ? `"${clip(said, 120)}" ${reason}` : reason,
        data: { conversationId: chat.id },
        channel: 'in_app',
      });
      await this.queue.add(
        'waiting',
        {
          conversationId: chat.id,
          handedOverAt: chat.handedOverAt.toISOString(),
        },
        {
          jobId: `waiting-${chat.id}-${chat.handedOverAt.getTime()}`,
          delay: QUIET_WAIT_MS,
          removeOnComplete: true,
          removeOnFail: 100,
        },
      );
    });
  }

  /**
   * Five minutes after a handover: still waiting, with nobody from the
   * team replying since, the store is emailed and the customer hears from
   * the agent. Each once, however many times this runs.
   */
  async stillWaiting(conversationId: string, handedOverAt: Date) {
    const chat = await this.conversations.get(conversationId);
    if (
      chat.status !== 'open' ||
      chat.handledBy !== 'team' ||
      chat.handedOverAt?.getTime() !== handedOverAt.getTime()
    ) {
      return;
    }
    if (await this.conversations.teamRepliedSince(chat.id, handedOverAt)) {
      return;
    }
    const [thread, agent, storeName] = await Promise.all([
      this.conversations.thread(chat.companyId, chat.id),
      this.settings.get(chat.companyId, chat.storeId),
      this.storeName(chat.storeId),
    ]);
    const agentName = agent?.name || 'The assistant';

    if (await this.conversations.claimAlert(chat.id, handedOverAt, 'email')) {
      await this.safely('email', async () => {
        const to = await this.preferences.storeEmailRecipients(
          chat.storeId,
          'chats',
        );
        await this.email.send(to, {
          storeName,
          agentName,
          customerName: nameOf(thread),
          contactEmail:
            (thread.customer?.email as string | null) ?? chat.contactEmail,
          contactPhone:
            (thread.customer?.phone as string | null) ?? chat.contactPhone,
          reason: reasonInWords(chat.handoverReason, agentName),
          waitingMinutes: Math.max(
            1,
            Math.round((Date.now() - handedOverAt.getTime()) / 60_000),
          ),
          messages: lastMessages(thread, agentName, EMAIL_MESSAGES),
          chatUrl: `${process.env.CLIENT_DASHBOARD_URL ?? ''}/chats?c=${chat.id}`,
        });
      });
    }

    // Not while the agent isn't answering here (paused, off for this
    // channel, not on the plan): the merchant may be answering themselves.
    // Nor once Instagram's 24 hours to reply are up.
    const answering =
      canReply(chat) &&
      (await this.live.liveOn(
        chat.companyId,
        chat.storeId,
        chat.channel as AgentChannel,
      ));
    if (
      answering &&
      (await this.conversations.claimAlert(chat.id, handedOverAt, 'quietReply'))
    ) {
      await this.conversations.addMessage(chat, {
        author: 'agent',
        body: holdingMessage(
          chat.handoverKind,
          ownerOf(agent, storeName),
          agent?.tone === 'formal',
        ),
      });
    }
  }

  @OnEvent('chat.customer_replied', { async: true })
  async customerReplied(e: DomainEventPayloads['chat.customer_replied']) {
    await this.safely('chat.customer_replied', async () => {
      if (await this.alertedRecently(e.userId, e.conversationId)) return;
      const thread = await this.conversations.thread(
        e.companyId,
        e.conversationId,
      );
      const said = lastSaid(thread);
      await this.notifications.create({
        companyId: e.companyId,
        storeId: e.storeId,
        userId: e.userId,
        type: 'chat_customer_replied',
        title: `${whoIs(thread)} replied`,
        body: said ? `"${clip(said, 160)}"` : null,
        data: { conversationId: e.conversationId },
        channel: 'in_app',
      });
    });
  }

  /** Whether this person was told about this chat a moment ago. */
  private async alertedRecently(userId: string, conversationId: string) {
    const since = new Date(Date.now() - REPLY_ALERT_GAP_MS);
    const [row] = await this.db
      .select({ id: notifications.id })
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, userId),
          eq(notifications.type, 'chat_customer_replied'),
          sql`${notifications.data}->>'conversationId' = ${conversationId}`,
          gte(notifications.createdAt, since),
        ),
      )
      .orderBy(desc(notifications.createdAt))
      .limit(1);
    return !!row;
  }

  private async storeName(storeId: string) {
    const [row] = await this.db
      .select({ name: stores.name })
      .from(stores)
      .where(eq(stores.id, storeId))
      .limit(1);
    return row?.name?.trim() || 'Your store';
  }

  private async safely(what: string, fn: () => Promise<void>) {
    try {
      await fn();
    } catch (err: any) {
      this.logger.warn(`Chat alert (${what}) failed: ${err?.message}`);
    }
  }
}

/** The customer's name, or their @handle on Instagram. */
function nameOf(thread: Thread): string | null {
  return contactLabel({
    ...thread.conversation,
    customerName: thread.customer?.name as string | null | undefined,
  });
}

/** The customer as the team knows them, or "A visitor". */
function whoIs(thread: Thread): string {
  return nameOf(thread) ?? 'A visitor';
}

/** What the customer said last. */
function lastSaid(thread: Thread): string | null {
  const last = [...thread.messages]
    .reverse()
    .find((m) => m.author === 'customer');
  return last ? messageText(last) || null : null;
}

/** The last few messages, oldest first, with who wrote each. */
function lastMessages(thread: Thread, agentName: string, count: number) {
  const who = whoIs(thread);
  return thread.messages
    .filter((m) => m.direction !== 'event')
    .slice(-count)
    .map((m) => ({
      from:
        m.author === 'customer'
          ? who
          : m.author === 'agent'
            ? agentName
            : m.staffName || 'The team',
      text: clip(messageText(m), 500),
    }));
}
