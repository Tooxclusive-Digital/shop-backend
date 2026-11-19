import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, gt, gte, isNull, lt, ne, sql } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { DomainEvents } from 'src/infrastructure/events/domain-events';
import {
  agentLogs,
  conversationMessages,
  conversations,
  customers,
  orders,
  users,
} from 'src/infrastructure/drizzle/schema';

export type Conversation = typeof conversations.$inferSelect;
export type ConversationMessage = typeof conversationMessages.$inferSelect;
export type MessageAuthor = 'customer' | 'agent' | 'staff' | 'system';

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

/**
 * Conversations with customers, and their messages: the website chat now,
 * other channels later. Who may see or answer them is decided by the
 * caller (the storefront's visitor token, or a staff member's access).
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
   * Adds a message and moves the conversation along: its last activity,
   * and for a customer's message, the time and the unread count.
   */
  async addMessage(
    conversation: Pick<Conversation, 'id' | 'companyId'>,
    message: {
      author: MessageAuthor;
      body: string;
      sentByUserId?: string | null;
      agentLogId?: string | null;
    },
  ) {
    const now = new Date();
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
        createdAt: now,
      })
      .returning();
    await this.db
      .update(conversations)
      .set({
        lastMessageAt: now,
        updatedAt: now,
        ...(direction === 'in'
          ? {
              lastInboundAt: now,
              unreadCount: sql`${conversations.unreadCount} + 1`,
            }
          : {}),
      })
      .where(eq(conversations.id, conversation.id));
    return row;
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

  async setContact(
    conversationId: string,
    contact: {
      name?: string | null;
      phone?: string | null;
      email?: string | null;
    },
  ) {
    const [row] = await this.db
      .update(conversations)
      .set({
        ...(contact.name !== undefined ? { contactName: contact.name } : {}),
        ...(contact.phone !== undefined ? { contactPhone: contact.phone } : {}),
        ...(contact.email !== undefined ? { contactEmail: contact.email } : {}),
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

  /** How many chats are in each tab, and how many are unread. */
  async counts(companyId: string, storeId: string) {
    const scope = and(
      eq(conversations.companyId, companyId),
      eq(conversations.storeId, storeId),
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

  /**
   * One tab's chats, newest first, each with its last message and who the
   * customer is. Older pages by `before` (a last-message time).
   */
  async list(
    companyId: string,
    storeId: string,
    tab: InboxTab,
    opts: { before?: Date | null; limit?: number } = {},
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
        customerId: conversations.customerId,
        customerName: customers.displayName,
        lastAuthor: this.lastAuthor(),
        lastBody: sql<
          string | null
        >`(select m.body from ${conversationMessages} m where m.conversation_id = ${conversations.id} and m.direction <> 'event' order by m.created_at desc limit 1)`,
      })
      .from(conversations)
      .leftJoin(customers, eq(customers.id, conversations.customerId))
      .where(
        and(
          eq(conversations.companyId, companyId),
          eq(conversations.storeId, storeId),
          this.tabWhere(tab),
          opts.before
            ? lt(conversations.lastMessageAt, opts.before)
            : undefined,
        ),
      )
      .orderBy(desc(conversations.lastMessageAt))
      .limit(Math.min(opts.limit ?? PAGE, PAGE));
    return rows.map((r) => ({
      ...r,
      name: r.customerName || r.contactName || null,
      lastBody: r.lastBody ? r.lastBody.slice(0, 160) : null,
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
        staffName: users.firstName,
        toolCalls: agentLogs.toolCalls,
      })
      .from(conversationMessages)
      .leftJoin(users, eq(users.id, conversationMessages.sentByUserId))
      .leftJoin(agentLogs, eq(agentLogs.id, conversationMessages.agentLogId))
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
      messages: messages.map(({ toolCalls, ...m }) => ({
        ...m,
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
      })),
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

  /** Whether the customer spoke last (events left out). */
  async customerSpokeLast(conversationId: string) {
    const [last] = await this.db
      .select({ author: conversationMessages.author })
      .from(conversationMessages)
      .where(
        and(
          eq(conversationMessages.conversationId, conversationId),
          ne(conversationMessages.direction, 'event'),
        ),
      )
      .orderBy(desc(conversationMessages.createdAt))
      .limit(1);
    return last?.author === 'customer';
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
