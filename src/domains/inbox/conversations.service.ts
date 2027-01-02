import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  ne,
  sql,
} from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { DomainEvents } from 'src/infrastructure/events/domain-events';
import {
  agentLogs,
  conversationMessages,
  conversations,
  customers,
  messagingChannels,
  orders,
  users,
} from 'src/infrastructure/drizzle/schema';
import {
  messageText,
  shownAttachments,
  type ChatAttachment,
} from './attachments';
import { canReply, replyClosesAt } from './reply-window';
import { unanswered } from './unanswered';

export type Conversation = typeof conversations.$inferSelect;
export type ConversationMessage = typeof conversationMessages.$inferSelect;
export type MessageAuthor = 'customer' | 'agent' | 'staff' | 'system';
/** An account a store has connected, as its chats need it. */
export type ChatChannel = Pick<
  typeof messagingChannels.$inferSelect,
  'id' | 'companyId' | 'storeId' | 'kind'
>;

/** Where chats come in, for the channel filter. */
export const INBOX_CHANNELS = ['web', 'instagram'] as const;
export type InboxChannel = (typeof INBOX_CHANNELS)[number];

/**
 * Chats' tabs in the admin. Needs you: the team has the chat and owes the
 * customer a reply. Agent: the agent is answering. Team: the team has it.
 * All: every chat, closed ones too.
 */
export const INBOX_TABS = ['needs', 'agent', 'team', 'all'] as const;
export type InboxTab = (typeof INBOX_TABS)[number];

// The most a customer message may be, and how many messages are read back
// at once.
export const MESSAGE_MAX_CHARS = 2000;
const PAGE = 50;

const hash = (token: string) =>
  createHash('sha256').update(token).digest('hex');

// Drizzle writes these columns as UTC without a zone; the same by hand.
const at = (date: Date) => sql`${date.toISOString()}::timestamp`;

/** The customer as the team sees them: a name, or their @handle. */
export function contactLabel(c: {
  customerName?: string | null;
  contactName?: string | null;
  contactHandle?: string | null;
}): string | null {
  return (
    c.customerName?.trim() ||
    c.contactName?.trim() ||
    (c.contactHandle ? `@${c.contactHandle}` : null)
  );
}

/**
 * Conversations with customers, and their messages: the website chat and
 * Instagram. Who may see or answer them is decided by the caller (the
 * storefront's visitor token, or a staff member's access).
 */
@Injectable()
export class ConversationsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly events: DomainEvents,
  ) {}

  /**
   * A website chat, and the token that opens it again. Only the token's
   * hash is kept.
   */
  async startWebChat(
    companyId: string,
    storeId: string,
    input: {
      customerId?: string | null;
      pageUrl?: string | null;
      productSlug?: string | null;
    },
  ) {
    const token = randomBytes(32).toString('base64url');
    const [conversation] = await this.db
      .insert(conversations)
      .values({
        companyId,
        storeId,
        channel: 'web',
        visitorTokenHash: hash(token),
        customerId: input.customerId ?? null,
        pageUrl: input.pageUrl ?? null,
        productSlug: input.productSlug ?? null,
      })
      .returning();
    return { conversation, token };
  }

  /** The store's website chat for this token, or null. */
  async findByVisitorToken(storeId: string, token: string) {
    if (!token) return null;
    const [row] = await this.db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.storeId, storeId),
          eq(conversations.visitorTokenHash, hash(token)),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async get(conversationId: string) {
    const [row] = await this.db
      .select()
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1);
    if (!row) throw new NotFoundException('Conversation not found');
    return row;
  }

  /**
   * This customer's chat on a connected account, started if it's their
   * first message. Two messages arriving together find the same one.
   */
  async channelChat(
    channel: ChatChannel,
    contactId: string,
    handledBy: 'agent' | 'team',
  ): Promise<{ conversation: Conversation; started: boolean }> {
    const [started] = await this.db
      .insert(conversations)
      .values({
        companyId: channel.companyId,
        storeId: channel.storeId,
        channel: channel.kind,
        channelId: channel.id,
        externalContactId: contactId,
        handledBy,
      })
      .onConflictDoNothing({
        target: [conversations.channelId, conversations.externalContactId],
      })
      .returning();
    if (started) return { conversation: started, started: true };
    const [found] = await this.db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.channelId, channel.id),
          eq(conversations.externalContactId, contactId),
        ),
      )
      .limit(1);
    if (!found) throw new NotFoundException('Conversation not found');
    return { conversation: found, started: false };
  }

  /**
   * Adds a message and moves the conversation along: its last activity,
   * and for a customer's message, the time and the unread count. A reply
   * on Instagram is saved as 'sending' and announced, for its sender to
   * deliver; on the website the visitor's page reads it.
   */
  async addMessage(
    conversation: Pick<Conversation, 'id' | 'companyId' | 'channel'>,
    message: {
      author: MessageAuthor;
      body: string;
      sentByUserId?: string | null;
      agentLogId?: string | null;
    },
  ): Promise<ConversationMessage> {
    const send =
      conversation.channel === 'instagram' &&
      (message.author === 'agent' || message.author === 'staff');
    const row = (await this.insertMessage(conversation, {
      ...message,
      deliveryStatus: send ? 'sending' : null,
    }))!;
    if (send) {
      this.events.emit('chat.message_out', {
        companyId: conversation.companyId,
        conversationId: conversation.id,
        messageId: row.id,
      });
    }
    return row;
  }

  /**
   * A message that already happened on the channel: the customer's, or one
   * the shop sent from the Instagram app. Null when it's saved already,
   * since the channel sends the same message again until we answer.
   */
  addExternal(
    conversation: Pick<Conversation, 'id' | 'companyId'>,
    message: {
      author: 'customer' | 'staff';
      body: string;
      externalId: string;
      attachments: ChatAttachment[];
      /** When we received it; now if not given. */
      receivedAt?: Date;
      /** When it was sent, by the channel's clock. */
      sentAt: Date;
    },
  ): Promise<ConversationMessage | null> {
    return this.insertMessage(conversation, message);
  }

  private async insertMessage(
    conversation: Pick<Conversation, 'id' | 'companyId'>,
    message: {
      author: MessageAuthor;
      body: string;
      sentByUserId?: string | null;
      agentLogId?: string | null;
      externalId?: string;
      attachments?: ChatAttachment[];
      deliveryStatus?: 'sending' | null;
      receivedAt?: Date;
      sentAt?: Date;
    },
  ): Promise<ConversationMessage | null> {
    const now = new Date();
    // Ordered by when we got it, so a message that comes in just after a
    // reply, but was written just before it, still counts as unanswered.
    const createdAt = message.receivedAt ?? now;
    const direction =
      message.author === 'customer'
        ? 'in'
        : message.author === 'system'
          ? 'event'
          : 'out';
    const [row] = await this.db
      .insert(conversationMessages)
      .values({
        companyId: conversation.companyId,
        conversationId: conversation.id,
        direction,
        author: message.author,
        body: message.body.slice(0, MESSAGE_MAX_CHARS * 4),
        sentByUserId: message.sentByUserId ?? null,
        agentLogId: message.agentLogId ?? null,
        externalId: message.externalId ?? null,
        attachments: message.attachments?.length ? message.attachments : null,
        deliveryStatus: message.deliveryStatus ?? null,
        createdAt,
      })
      .onConflictDoNothing({
        target: [
          conversationMessages.externalId,
          conversationMessages.conversationId,
        ],
      })
      .returning();
    if (!row) return null;
    const sentAt =
      message.sentAt && message.sentAt < now ? message.sentAt : now;
    await this.db
      .update(conversations)
      .set({
        lastMessageAt: sql`greatest(${conversations.lastMessageAt}, ${at(createdAt)})`,
        updatedAt: now,
        ...(direction === 'in'
          ? {
              lastInboundAt: sql`greatest(${conversations.lastInboundAt}, ${at(sentAt)})`,
              unreadCount: sql`${conversations.unreadCount} + 1`,
            }
          : {}),
      })
      .where(eq(conversations.id, conversation.id));
    return row;
  }

  /** A message on a connected account, by the channel's own id for it. */
  async byExternalId(channelId: string, externalId: string) {
    const [row] = await this.db
      .select({ message: conversationMessages })
      .from(conversationMessages)
      .innerJoin(
        conversations,
        eq(conversations.id, conversationMessages.conversationId),
      )
      .where(
        and(
          eq(conversationMessages.externalId, externalId),
          eq(conversations.channelId, channelId),
        ),
      )
      .limit(1);
    return row?.message ?? null;
  }

  // ── Sending on a channel ────────────────────────────────────────────

  /** Replies still to be sent, in the order they were written. */
  unsentReplies(conversationId: string) {
    return this.db
      .select()
      .from(conversationMessages)
      .where(
        and(
          eq(conversationMessages.conversationId, conversationId),
          eq(conversationMessages.deliveryStatus, 'sending'),
        ),
      )
      .orderBy(asc(conversationMessages.createdAt));
  }

  async markSent(messageId: string, externalId: string | null) {
    await this.db
      .update(conversationMessages)
      .set({ deliveryStatus: 'sent', deliveryError: null })
      .where(eq(conversationMessages.id, messageId));
    if (!externalId) return;
    // On its own: if the id was somehow saved already, the reply still
    // counts as sent.
    await this.db
      .update(conversationMessages)
      .set({ externalId })
      .where(eq(conversationMessages.id, messageId))
      .catch(() => undefined);
  }

  async markFailed(messageId: string, reason: string) {
    await this.db
      .update(conversationMessages)
      .set({ deliveryStatus: 'failed', deliveryError: reason })
      .where(eq(conversationMessages.id, messageId));
  }

  // ── Attachments ─────────────────────────────────────────────────────

  async getMessage(messageId: string) {
    const [row] = await this.db
      .select()
      .from(conversationMessages)
      .where(eq(conversationMessages.id, messageId))
      .limit(1);
    return row ?? null;
  }

  /**
   * Saves the copies made of a message's files. False when the customer
   * took the message back in the meantime, so the copies can go too.
   */
  async setAttachments(messageId: string, attachments: ChatAttachment[]) {
    const rows = await this.db
      .update(conversationMessages)
      .set({ attachments })
      .where(
        and(
          eq(conversationMessages.id, messageId),
          sql`not (${conversationMessages.attachments} @> '[{"kind":"unsent"}]'::jsonb)`,
        ),
      )
      .returning({ id: conversationMessages.id });
    return rows.length > 0;
  }

  /**
   * The customer took a message back: what it said goes, and only that
   * there was one stays. Returns the keys of its files, to delete.
   */
  async unsend(channelId: string, externalId: string): Promise<string[]> {
    const message = await this.byExternalId(channelId, externalId);
    if (!message) return [];
    await this.db
      .update(conversationMessages)
      .set({ body: '', attachments: [{ kind: 'unsent' }] })
      .where(eq(conversationMessages.id, message.id));
    return (message.attachments ?? [])
      .map((a) => a.key)
      .filter((k): k is string => !!k);
  }

  /** Messages after one (by id), oldest first; all of them without one. */
  async messagesAfter(conversationId: string, afterId?: string | null) {
    let since: Date | null = null;
    if (afterId) {
      const [after] = await this.db
        .select({ createdAt: conversationMessages.createdAt })
        .from(conversationMessages)
        .where(
          and(
            eq(conversationMessages.id, afterId),
            eq(conversationMessages.conversationId, conversationId),
          ),
        )
        .limit(1);
      since = after?.createdAt ?? null;
    }
    return this.db
      .select()
      .from(conversationMessages)
      .where(
        and(
          eq(conversationMessages.conversationId, conversationId),
          since ? gt(conversationMessages.createdAt, since) : undefined,
        ),
      )
      .orderBy(asc(conversationMessages.createdAt))
      .limit(PAGE);
  }

  /** The last messages, oldest first, for the agent's view of the chat. */
  async recentMessages(conversationId: string, limit = 20) {
    const rows = await this.db
      .select()
      .from(conversationMessages)
      .where(eq(conversationMessages.conversationId, conversationId))
      .orderBy(desc(conversationMessages.createdAt))
      .limit(limit);
    return rows.reverse();
  }

  /** The customer's messages a turn of the agent's answered. */
  async markAnswered(messageIds: string[], agentLogId: string) {
    await this.db
      .update(conversationMessages)
      .set({ agentLogId })
      .where(inArray(conversationMessages.id, messageIds));
  }

  /** Whether the customer has said something nobody has answered. */
  async awaitsReply(conversationId: string) {
    return unanswered(await this.recentMessages(conversationId)).length > 0;
  }

  async setContact(
    conversationId: string,
    contact: {
      name?: string | null;
      phone?: string | null;
      email?: string | null;
      handle?: string | null;
    },
  ) {
    const [row] = await this.db
      .update(conversations)
      .set({
        ...(contact.name !== undefined ? { contactName: contact.name } : {}),
        ...(contact.phone !== undefined ? { contactPhone: contact.phone } : {}),
        ...(contact.email !== undefined ? { contactEmail: contact.email } : {}),
        ...(contact.handle !== undefined
          ? { contactHandle: contact.handle }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, conversationId))
      .returning();
    return row;
  }

  /**
   * The agent passed the chat to the team: it waits in "Needs you", and
   * the team is told (ChatAlertsService).
   */
  async handOver(
    conversation: Pick<Conversation, 'id' | 'companyId' | 'storeId'>,
    reason: string,
    kind: 'cant_answer' | 'needs_person',
  ) {
    const now = new Date();
    await this.db
      .update(conversations)
      .set({
        handledBy: 'team',
        handoverReason: reason,
        handoverKind: kind,
        handedOverAt: now,
        // A new wait: none of its alerts have gone yet.
        alertEmailedAt: null,
        quietReplyAt: null,
        updatedAt: now,
      })
      .where(eq(conversations.id, conversation.id));
    this.events.emit('chat.handed_over', {
      companyId: conversation.companyId,
      storeId: conversation.storeId,
      conversationId: conversation.id,
    });
  }

  /**
   * Leaves the chat to the team without telling anyone: the agent doesn't
   * answer this channel, so a new message is nothing unusual. It waits in
   * "Needs you" like any other.
   */
  async leaveToTeam(conversationId: string) {
    await this.db
      .update(conversations)
      .set({ handledBy: 'team', updatedAt: new Date() })
      .where(eq(conversations.id, conversationId));
  }

  /**
   * Starts the chat afresh: open, with nobody's name on it. For a customer
   * writing again in a chat that was closed, or one nobody has answered.
   */
  async restart(conversationId: string, handledBy: 'agent' | 'team') {
    const [row] = await this.db
      .update(conversations)
      .set({
        status: 'open',
        handledBy,
        assignedUserId: null,
        handoverReason: null,
        handoverKind: null,
        handedOverAt: null,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, conversationId))
      .returning();
    return row;
  }

  /**
   * Someone answered from the Instagram app: the chat is the team's, and
   * they've seen it.
   */
  async answeredElsewhere(conversationId: string) {
    await this.db
      .update(conversations)
      .set({ handledBy: 'team', unreadCount: 0, updatedAt: new Date() })
      .where(eq(conversations.id, conversationId));
  }

  /**
   * Whether the team can reply now, until when, and why not: Instagram's
   * 24 hours are up, or the account isn't connected any more.
   */
  async replyState(
    conversation: Pick<Conversation, 'channel' | 'channelId' | 'lastInboundAt'>,
  ): Promise<{
    open: boolean;
    closesAt: Date | null;
    reason: 'window' | 'disconnected' | null;
  }> {
    if (conversation.channel === 'web') {
      return { open: true, closesAt: null, reason: null };
    }
    const [channel] = conversation.channelId
      ? await this.db
          .select({ status: messagingChannels.status })
          .from(messagingChannels)
          .where(eq(messagingChannels.id, conversation.channelId))
          .limit(1)
      : [];
    const closesAt = replyClosesAt(conversation);
    if (channel?.status !== 'connected') {
      return { open: false, closesAt, reason: 'disconnected' };
    }
    return canReply(conversation)
      ? { open: true, closesAt, reason: null }
      : { open: false, closesAt, reason: 'window' };
  }

  /** Whether someone on the team has written since then. */
  async teamRepliedSince(conversationId: string, since: Date) {
    const [row] = await this.db
      .select({ id: conversationMessages.id })
      .from(conversationMessages)
      .where(
        and(
          eq(conversationMessages.conversationId, conversationId),
          eq(conversationMessages.author, 'staff'),
          gte(conversationMessages.createdAt, since),
        ),
      )
      .limit(1);
    return !!row;
  }

  /**
   * Marks one of a handover's alerts as sent, if it hasn't gone and the
   * chat is still on that handover. True for the one caller that marked
   * it, so a check run twice sends nothing twice.
   */
  async claimAlert(
    conversationId: string,
    handedOverAt: Date,
    alert: 'email' | 'quietReply',
  ) {
    const column =
      alert === 'email'
        ? conversations.alertEmailedAt
        : conversations.quietReplyAt;
    const rows = await this.db
      .update(conversations)
      .set(
        alert === 'email'
          ? { alertEmailedAt: new Date() }
          : { quietReplyAt: new Date() },
      )
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.handedOverAt, handedOverAt),
          isNull(column),
        ),
      )
      .returning({ id: conversations.id });
    return rows.length > 0;
  }

  // ── The admin's Chats ───────────────────────────────────────────────

  /** The author of the chat's last message (events left out). */
  private lastAuthor() {
    return sql<string>`(select m.author from ${conversationMessages} m where m.conversation_id = ${conversations.id} and m.direction <> 'event' order by m.created_at desc limit 1)`;
  }

  private tabWhere(tab: InboxTab) {
    const open = eq(conversations.status, 'open');
    switch (tab) {
      case 'needs':
        return and(
          open,
          eq(conversations.handledBy, 'team'),
          sql`coalesce(${this.lastAuthor()}, '') <> 'staff'`,
        );
      case 'agent':
        return and(open, eq(conversations.handledBy, 'agent'));
      case 'team':
        return and(open, eq(conversations.handledBy, 'team'));
      default:
        return undefined;
    }
  }

  /**
   * How many chats are in each tab, and how many are unread: all of them,
   * or one channel's.
   */
  async counts(
    companyId: string,
    storeId: string,
    channel?: InboxChannel | null,
  ) {
    const scope = and(
      eq(conversations.companyId, companyId),
      eq(conversations.storeId, storeId),
      channel ? eq(conversations.channel, channel) : undefined,
    );
    const [row] = await this.db
      .select({
        needs: sql<number>`count(*) filter (where ${this.tabWhere('needs')})`,
        agent: sql<number>`count(*) filter (where ${this.tabWhere('agent')})`,
        team: sql<number>`count(*) filter (where ${this.tabWhere('team')})`,
        all: sql<number>`count(*)`,
        unread: sql<number>`coalesce(sum(${conversations.unreadCount}) filter (where ${conversations.status} = 'open'), 0)`,
      })
      .from(conversations)
      .where(scope);
    return {
      needs: Number(row?.needs ?? 0),
      agent: Number(row?.agent ?? 0),
      team: Number(row?.team ?? 0),
      all: Number(row?.all ?? 0),
      unread: Number(row?.unread ?? 0),
    };
  }

  /** Whether the store has, or has had, an Instagram account connected. */
  async usesInstagram(companyId: string, storeId: string) {
    const [row] = await this.db
      .select({ id: messagingChannels.id })
      .from(messagingChannels)
      .where(
        and(
          eq(messagingChannels.companyId, companyId),
          eq(messagingChannels.storeId, storeId),
          eq(messagingChannels.kind, 'instagram'),
        ),
      )
      .limit(1);
    return !!row;
  }

  /**
   * One tab's chats, newest first, each with its last message and who the
   * customer is. Older pages by `before` (a last-message time).
   */
  async list(
    companyId: string,
    storeId: string,
    tab: InboxTab,
    opts: {
      before?: Date | null;
      limit?: number;
      channel?: InboxChannel | null;
    } = {},
  ) {
    const rows = await this.db
      .select({
        id: conversations.id,
        channel: conversations.channel,
        status: conversations.status,
        handledBy: conversations.handledBy,
        handoverReason: conversations.handoverReason,
        handoverKind: conversations.handoverKind,
        unreadCount: conversations.unreadCount,
        lastMessageAt: conversations.lastMessageAt,
        contactName: conversations.contactName,
        contactPhone: conversations.contactPhone,
        contactEmail: conversations.contactEmail,
        contactHandle: conversations.contactHandle,
        customerId: conversations.customerId,
        customerName: customers.displayName,
        lastAuthor: this.lastAuthor(),
        lastBody: sql<
          string | null
        >`(select m.body from ${conversationMessages} m where m.conversation_id = ${conversations.id} and m.direction <> 'event' order by m.created_at desc limit 1)`,
        lastAttachments: sql<
          ChatAttachment[] | null
        >`(select m.attachments from ${conversationMessages} m where m.conversation_id = ${conversations.id} and m.direction <> 'event' order by m.created_at desc limit 1)`,
      })
      .from(conversations)
      .leftJoin(customers, eq(customers.id, conversations.customerId))
      .where(
        and(
          eq(conversations.companyId, companyId),
          eq(conversations.storeId, storeId),
          this.tabWhere(tab),
          opts.channel ? eq(conversations.channel, opts.channel) : undefined,
          opts.before
            ? lt(conversations.lastMessageAt, opts.before)
            : undefined,
        ),
      )
      .orderBy(desc(conversations.lastMessageAt))
      .limit(Math.min(opts.limit ?? PAGE, PAGE));
    return rows.map(({ lastAttachments, ...r }) => ({
      ...r,
      name: contactLabel(r),
      lastBody:
        messageText({
          body: r.lastBody ?? '',
          attachments: lastAttachments,
        }).slice(0, 160) || null,
    }));
  }

  /** The chat in this company, or not found. */
  async getForCompany(companyId: string, conversationId: string) {
    const [row] = await this.db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.companyId, companyId),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Conversation not found');
    return row;
  }

  /**
   * One chat for the admin: its messages (the agent's with what it looked
   * up, the team's with who wrote them), and its customer with their
   * latest orders.
   */
  async thread(companyId: string, conversationId: string) {
    const conversation = await this.getForCompany(companyId, conversationId);
    const messages = await this.db
      .select({
        id: conversationMessages.id,
        direction: conversationMessages.direction,
        author: conversationMessages.author,
        body: conversationMessages.body,
        createdAt: conversationMessages.createdAt,
        attachments: conversationMessages.attachments,
        deliveryStatus: conversationMessages.deliveryStatus,
        deliveryError: conversationMessages.deliveryError,
        sentByUserId: conversationMessages.sentByUserId,
        externalId: conversationMessages.externalId,
        staffName: users.firstName,
        toolCalls: agentLogs.toolCalls,
      })
      .from(conversationMessages)
      .leftJoin(users, eq(users.id, conversationMessages.sentByUserId))
      .leftJoin(
        agentLogs,
        and(
          eq(agentLogs.id, conversationMessages.agentLogId),
          eq(conversationMessages.author, 'agent'),
        ),
      )
      .where(eq(conversationMessages.conversationId, conversationId))
      .orderBy(asc(conversationMessages.createdAt))
      .limit(500);

    let customer: Record<string, unknown> | null = null;
    if (conversation.customerId) {
      const [c] = await this.db
        .select({
          id: customers.id,
          name: customers.displayName,
          email: customers.billingEmail,
          phone: customers.phone,
        })
        .from(customers)
        .where(
          and(
            eq(customers.id, conversation.customerId),
            eq(customers.companyId, companyId),
          ),
        )
        .limit(1);
      if (c) {
        const recent = await this.db
          .select({
            id: orders.id,
            orderNumber: orders.orderNumber,
            status: orders.status,
            total: orders.total,
            currency: orders.currency,
            createdAt: orders.createdAt,
          })
          .from(orders)
          .where(
            and(
              eq(orders.companyId, companyId),
              eq(orders.customerId, c.id),
              ne(orders.status, 'draft'),
            ),
          )
          .orderBy(desc(orders.createdAt))
          .limit(3);
        customer = { ...c, orders: recent };
      }
    }

    return {
      conversation,
      customer,
      // Whether the team can reply here now, and until when.
      reply: await this.replyState(conversation),
      messages: messages.map(
        ({ toolCalls, sentByUserId, externalId, ...m }) => ({
          ...m,
          attachments: shownAttachments(m.attachments),
          // The team's, but not written in Chats: sent from the Instagram app.
          fromApp:
            m.author === 'staff' &&
            !sentByUserId &&
            !!externalId &&
            !m.deliveryStatus,
          // What the agent looked up for this reply, by tool.
          lookedUp: Array.isArray(toolCalls)
            ? [
                ...new Set(
                  (toolCalls as Array<{ name?: string }>)
                    .map((t) => t?.name)
                    .filter((n): n is string => !!n && n !== 'hand_over'),
                ),
              ]
            : [],
        }),
      ),
    };
  }

  /** The chat seen by the team: its unread count goes back to nothing. */
  async markRead(conversationId: string) {
    await this.db
      .update(conversations)
      .set({ unreadCount: 0 })
      .where(eq(conversations.id, conversationId));
  }

  /**
   * The team has the chat: the agent stops answering it until it's handed
   * back. Assigned to whoever took it, if nobody had it.
   */
  async takeOver(conversation: Conversation, userId: string) {
    await this.db
      .update(conversations)
      .set({
        handledBy: 'team',
        assignedUserId: conversation.assignedUserId ?? userId,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, conversation.id));
  }

  /** Back to the agent: it answers again, and the handover is cleared. */
  async handBack(conversation: Conversation) {
    await this.db
      .update(conversations)
      .set({
        handledBy: 'agent',
        handoverReason: null,
        handoverKind: null,
        handedOverAt: null,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, conversation.id));
  }

  async setStatus(conversationId: string, status: 'open' | 'closed') {
    await this.db
      .update(conversations)
      .set({ status, updatedAt: new Date() })
      .where(eq(conversations.id, conversationId));
  }

  /** The newest customer message, for queueing the agent's reply to it. */
  async lastCustomerMessageId(conversationId: string) {
    const [last] = await this.db
      .select({ id: conversationMessages.id })
      .from(conversationMessages)
      .where(
        and(
          eq(conversationMessages.conversationId, conversationId),
          eq(conversationMessages.author, 'customer'),
        ),
      )
      .orderBy(desc(conversationMessages.createdAt))
      .limit(1);
    return last?.id ?? null;
  }
}
