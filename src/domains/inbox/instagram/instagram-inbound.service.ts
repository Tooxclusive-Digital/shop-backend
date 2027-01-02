import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { DomainEvents } from 'src/infrastructure/events/domain-events';
import { AgentLiveService } from 'src/domains/agent/services/agent-live.service';
import {
  ConversationsService,
  type Conversation,
  type ConversationMessage,
} from '../conversations.service';
import { metaApp } from './instagram.config';
import {
  InstagramChannelsService,
  type MessagingChannel,
} from './instagram-channels.service';
import {
  batchesOf,
  readMessage,
  type InstagramBatch,
  type InstagramEvent,
} from './instagram-events';
import { InstagramGraph, InstagramGraphError } from './instagram-graph';
import { InstagramMediaService } from './instagram-media.service';
import {
  addInstagramJob,
  INSTAGRAM_QUEUE,
  shortId,
  wasSentByUs,
  type InstagramJobs,
} from './instagram-queue';

/**
 * How long a message sent from the account waits before it counts as the
 * merchant's own. Meta can tell us about one of ours before it has
 * answered the call that sent it.
 */
export const ECHO_WAIT_MS = 8000;

const DAY_SECONDS = 24 * 60 * 60;

/**
 * Instagram DMs coming in (workspace/docs/social-inbox/instagram.md). A
 * customer's message lands in their chat and goes the website chat's way:
 * the agent answers when it's switched on for Instagram, or the team does.
 * What the merchant sends from the Instagram app lands there too, and the
 * agent then leaves that chat to them.
 */
@Injectable()
export class InstagramInboundService {
  private readonly logger = new Logger(InstagramInboundService.name);

  constructor(
    private readonly channels: InstagramChannelsService,
    private readonly conversations: ConversationsService,
    private readonly live: AgentLiveService,
    private readonly graph: InstagramGraph,
    private readonly media: InstagramMediaService,
    private readonly events: DomainEvents,
    @InjectQueue(INSTAGRAM_QUEUE) private readonly queue: Queue,
  ) {}

  /** Puts a webhook call's messages on the queue. Meta waits for this only. */
  async receive(payload: unknown) {
    for (const batch of batchesOf(payload)) {
      await addInstagramJob(this.queue, 'inbound', batch);
    }
  }

  /**
   * One call's messages for one account, in order. `again` is a second try
   * after a failure part-way, when some are saved already.
   */
  async handle(batch: InstagramBatch, again: boolean, now = new Date()) {
    const channel = await this.channels.byAccount(batch.accountId);
    if (!channel) {
      this.logger.warn(
        `Instagram messages for account ${batch.accountId}, which no store has connected`,
      );
      return;
    }
    for (const event of batch.events) {
      const m = event.message;
      if (!m?.mid || m.is_self) continue;
      if (m.is_deleted) {
        await this.media.remove(
          await this.conversations.unsend(channel.id, m.mid),
        );
      } else if (m.is_echo) {
        await this.echoArrived(channel, event, now);
      } else {
        await this.customerWrote(channel, event, again);
      }
    }
  }

  // ── The customer ────────────────────────────────────────────────────

  private async customerWrote(
    channel: MessagingChannel,
    event: InstagramEvent,
    again: boolean,
  ) {
    const m = event.message!;
    const contactId = event.sender?.id;
    if (!contactId || contactId === channel.externalAccountId) return;
    const { text, attachments } = readMessage(m);
    // A notice from Instagram itself, with nothing said.
    if (!text && !attachments.length) return;

    const agentAnswers = !!(await this.live.liveOn(
      channel.companyId,
      channel.storeId,
      'instagram',
    ));

    const saved = await this.conversations.byExternalId(channel.id, m.mid!);
    if (saved) {
      // Meta sends a message again until we answer. Only our own second
      // try has anything left to do.
      if (!again) return;
      const conversation = await this.conversations.get(saved.conversationId);
      await this.afterMessage(conversation, saved, agentAnswers);
      return;
    }

    const found = await this.conversations.channelChat(
      channel,
      contactId,
      agentAnswers ? 'agent' : 'team',
    );
    const conversation = found.started
      ? found.conversation
      : await this.pickedUp(found.conversation, agentAnswers);
    const message = await this.conversations.addExternal(conversation, {
      author: 'customer',
      body: text,
      externalId: m.mid!,
      attachments,
      sentAt: sentAt(event),
    });
    if (message) await this.afterMessage(conversation, message, agentAnswers);
  }

  /**
   * A customer has one chat with the account for good, so writing again can
   * start it afresh, as a new visit to the website would: when it was
   * closed, or when it was only the team's because the agent was off and
   * nobody has answered it.
   */
  private async pickedUp(
    conversation: Conversation,
    agentAnswers: boolean,
  ): Promise<Conversation> {
    if (conversation.status !== 'open') {
      return this.conversations.restart(
        conversation.id,
        agentAnswers ? 'agent' : 'team',
      );
    }
    const unclaimed =
      agentAnswers &&
      conversation.handledBy === 'team' &&
      !conversation.assignedUserId &&
      !conversation.handedOverAt &&
      !(await this.conversations.teamRepliedSince(
        conversation.id,
        new Date(0),
      ));
    return unclaimed
      ? this.conversations.restart(conversation.id, 'agent')
      : conversation;
  }

  private async afterMessage(
    conversation: Conversation,
    message: ConversationMessage,
    agentAnswers: boolean,
  ) {
    await this.fetchFiles(message);
    if (!conversation.contactHandle) {
      // Asked once a day at most: Meta doesn't give every name.
      await addInstagramJob(
        this.queue,
        'contact',
        { conversationId: conversation.id },
        { jobId: `contact-${conversation.id}`, keepFor: DAY_SECONDS },
      );
    }
    if (conversation.status !== 'open') return;
    if (conversation.handledBy === 'agent') {
      if (agentAnswers) {
        await this.live.queueReply(conversation.id, message.id);
      } else {
        await this.conversations.leaveToTeam(conversation.id);
      }
    } else if (conversation.assignedUserId) {
      // Someone has the chat: they're told the customer wrote.
      this.events.emit('chat.customer_replied', {
        companyId: conversation.companyId,
        storeId: conversation.storeId,
        conversationId: conversation.id,
        userId: conversation.assignedUserId,
      });
    }
  }

  /** Who a customer is, for the team and the agent. */
  async fetchContact(conversationId: string) {
    const conversation = await this.conversations.get(conversationId);
    const { channelId, externalContactId } = conversation;
    if (!channelId || !externalContactId || conversation.contactHandle) return;
    const channel = await this.channels.get(channelId);
    if (channel?.status !== 'connected') return;
    try {
      const who = await this.graph.customer(
        this.channels.token(channel),
        externalContactId,
      );
      const name = who?.name?.trim();
      const handle = who?.username?.trim();
      await this.conversations.setContact(conversationId, {
        // Never over a name already there.
        ...(name && !conversation.contactName ? { name } : {}),
        ...(handle ? { handle } : {}),
      });
    } catch (err) {
      if (!(err instanceof InstagramGraphError)) throw err;
      if (err.kind === 'token') await this.channels.needsReconnect(channel);
      if (err.kind === 'retry') throw err;
      // Otherwise Meta won't say who this is. The chat works without.
      this.logger.warn(`No name for an Instagram customer: ${err.message}`);
    }
  }

  // ── The account's own messages ──────────────────────────────────────

  /** Ours, or the merchant's from the Instagram app: looked at in a moment. */
  private async echoArrived(
    channel: MessagingChannel,
    event: InstagramEvent,
    now: Date,
  ) {
    const mid = event.message!.mid!;
    if (String(event.message!.app_id ?? '') === metaApp().id) return;
    if (await wasSentByUs(this.queue, mid)) return;
    await addInstagramJob(
      this.queue,
      'echo',
      {
        accountId: channel.externalAccountId,
        event,
        receivedAt: now.toISOString(),
      },
      { jobId: `echo-${shortId(mid)}`, delay: ECHO_WAIT_MS },
    );
  }

  async handleEcho({ accountId, event, receivedAt }: InstagramJobs['echo']) {
    const channel = await this.channels.byAccount(accountId);
    const m = event.message;
    const contactId = event.recipient?.id;
    if (!channel || !m?.mid || !contactId || contactId === accountId) return;
    if (await wasSentByUs(this.queue, m.mid)) return;
    if (await this.conversations.byExternalId(channel.id, m.mid)) return;
    const { text, attachments } = readMessage(m);
    if (!text && !attachments.length) return;

    const { conversation } = await this.conversations.channelChat(
      channel,
      contactId,
      'team',
    );
    if (text && (await this.stillSending(conversation.id, text))) return;

    const message = await this.conversations.addExternal(conversation, {
      author: 'staff',
      body: text,
      externalId: m.mid,
      attachments,
      receivedAt: new Date(receivedAt),
      sentAt: sentAt(event),
    });
    if (!message) return;
    await this.fetchFiles(message);
    await this.conversations.answeredElsewhere(conversation.id);
    if (conversation.handledBy !== 'agent') return;
    const agent = await this.live.liveOn(
      channel.companyId,
      channel.storeId,
      'instagram',
    );
    if (agent) {
      await this.conversations.addMessage(conversation, {
        author: 'system',
        body: `Someone replied from the Instagram app, so ${agent.name} stopped answering.`,
      });
    }
  }

  /** One of our replies, or a part of one, that isn't marked sent yet. */
  private async stillSending(conversationId: string, text: string) {
    const replies = await this.conversations.unsentReplies(conversationId);
    return replies.some((r) => r.body.includes(text));
  }

  private async fetchFiles(message: ConversationMessage) {
    if (!message.attachments?.some((a) => a.sourceUrl && !a.url)) return;
    await addInstagramJob(
      this.queue,
      'media',
      { messageId: message.id },
      { jobId: `media-${message.id}` },
    );
  }
}

/** When it was sent, by Meta's clock; never in the future. */
function sentAt(event: InstagramEvent): Date {
  const at = Number(event.timestamp);
  // Meta's docs give milliseconds; a value this small would be seconds.
  const ms = at > 0 && at < 1e11 ? at * 1000 : at;
  const now = Date.now();
  return new Date(ms > 0 && ms < now ? ms : now);
}
