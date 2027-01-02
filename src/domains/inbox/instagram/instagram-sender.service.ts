import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { OnEvent } from '@nestjs/event-emitter';
import { Queue } from 'bullmq';
import type { DomainEventPayloads } from 'src/infrastructure/events/domain-events';
import {
  ConversationsService,
  type Conversation,
  type ConversationMessage,
} from '../conversations.service';
import { canReply } from '../reply-window';
import {
  InstagramChannelsService,
  type MessagingChannel,
} from './instagram-channels.service';
import {
  InstagramGraph,
  InstagramGraphError,
  type GraphErrorKind,
} from './instagram-graph';
import {
  addInstagramJob,
  INSTAGRAM_QUEUE,
  redisOf,
  rememberSent,
} from './instagram-queue';
import { splitForInstagram } from './instagram-text';

// One sender per chat at a time, so replies go in the order written. Longer
// than the longest reply takes to send.
const LOCK_MS = 3 * 60_000;
const LOCKED_RETRY_MS = 1000;
const PROGRESS_SECONDS = 24 * 60 * 60;

/** Why a reply didn't go, for the team. */
export const NOT_SENT: Record<GraphErrorKind, string> = {
  token:
    'Instagram needs connecting again. Do that in Settings, then send this again.',
  retry: "Instagram didn't answer. Send this again in a few minutes.",
  window:
    "Instagram only allows replies for 24 hours after the customer's last message.",
  access_off:
    'Instagram is blocking replies from SalesCenta. In the Instagram app\'s message settings, turn on "Allow access to messages", then send this again.',
  other_app: 'Another app is handling this chat on Instagram.',
  unavailable: "This person can't get messages on Instagram right now.",
  refused: "Instagram didn't accept this message.",
};

/**
 * Replies going out on Instagram, the agent's and the team's: saved as
 * 'sending' (ConversationsService.addMessage), sent here in parts Meta
 * takes, then marked sent, or failed with why.
 */
@Injectable()
export class InstagramSenderService {
  private readonly logger = new Logger(InstagramSenderService.name);

  constructor(
    private readonly conversations: ConversationsService,
    private readonly channels: InstagramChannelsService,
    private readonly graph: InstagramGraph,
    @InjectQueue(INSTAGRAM_QUEUE) private readonly queue: Queue,
  ) {}

  @OnEvent('chat.message_out', { async: true })
  async replyWritten(e: DomainEventPayloads['chat.message_out']) {
    try {
      await addInstagramJob(
        this.queue,
        'send',
        { conversationId: e.conversationId },
        { jobId: `send-${e.messageId}` },
      );
    } catch (err) {
      this.logger.error(
        `Instagram reply ${e.messageId} not queued: ${(err as Error).message}`,
      );
      // Said now, rather than left "sending" for ever.
      await this.conversations
        .markFailed(e.messageId, NOT_SENT.retry)
        .catch(() => undefined);
    }
  }

  /**
   * Sends every reply waiting in the chat, oldest first. Throws when Meta
   * should be tried again; on the last try the reply is marked failed.
   */
  async deliver(conversationId: string, lastTry: boolean) {
    const redis = await redisOf(this.queue);
    const lock = `instagram:send:${conversationId}`;
    if (!(await redis.set(lock, '1', 'PX', LOCK_MS, 'NX'))) {
      await addInstagramJob(
        this.queue,
        'send',
        { conversationId },
        { delay: LOCKED_RETRY_MS },
      );
      return;
    }
    try {
      const replies = await this.conversations.unsentReplies(conversationId);
      if (!replies.length) return;
      const conversation = await this.conversations.get(conversationId);
      const channel = conversation.channelId
        ? await this.channels.get(conversation.channelId)
        : null;
      for (const reply of replies) {
        await this.send(conversation, channel, reply, lastTry);
      }
    } finally {
      await redis.del(lock);
    }
  }

  private async send(
    conversation: Conversation,
    channel: MessagingChannel | null,
    reply: ConversationMessage,
    lastTry: boolean,
  ) {
    const contactId = conversation.externalContactId;
    if (!contactId || !channel || channel.status !== 'connected') {
      await this.fail(conversation, reply, 'token', 0);
      return;
    }
    if (!canReply(conversation)) {
      await this.fail(conversation, reply, 'window', 0);
      return;
    }

    const redis = await redisOf(this.queue);
    const progress = `instagram:parts:${reply.id}`;
    const parts = splitForInstagram(reply.body);
    // What a try before this one already sent.
    let sent = Number((await redis.get(progress)) ?? 0);
    let firstId: string | null = null;
    try {
      const token = this.channels.token(channel);
      while (sent < parts.length) {
        const id = await this.graph.sendText(
          token,
          channel.externalAccountId,
          contactId,
          parts[sent],
        );
        sent += 1;
        firstId ??= id;
        await redis.set(progress, sent, 'EX', PROGRESS_SECONDS);
        if (id) await rememberSent(this.queue, id);
      }
    } catch (err) {
      const kind = err instanceof InstagramGraphError ? err.kind : 'retry';
      this.logger.warn(
        `Instagram reply ${reply.id} not sent (${kind}): ${(err as Error).message}`,
      );
      if (kind === 'retry' && !lastTry) throw err;
      if (kind === 'token') {
        await this.channels.needsReconnect(channel);
        // The rest of this chat's replies fail the same way, without asking.
        channel.status = 'needs_reconnect';
      }
      await this.fail(conversation, reply, kind, sent);
      return;
    }
    await this.conversations.markSent(reply.id, firstId);
    await redis.del(progress);
  }

  private async fail(
    conversation: Conversation,
    reply: ConversationMessage,
    kind: GraphErrorKind,
    partsSent: number,
  ) {
    await this.conversations.markFailed(
      reply.id,
      partsSent
        ? `Only the first part was sent. ${NOT_SENT[kind]}`
        : NOT_SENT[kind],
    );
    // The agent's answer never reached the customer, so a person should see
    // the chat. An account that needs reconnecting has its own alert.
    if (reply.author !== 'agent' || conversation.handledBy !== 'agent') return;
    if (kind === 'token') {
      await this.conversations.leaveToTeam(conversation.id);
    } else {
      await this.conversations.handOver(
        conversation,
        `The reply couldn't be sent. ${NOT_SENT[kind]}`,
        'needs_person',
      );
    }
    conversation.handledBy = 'team';
  }
}
