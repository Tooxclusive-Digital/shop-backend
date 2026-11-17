import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, gt, sql } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  conversationMessages,
  conversations,
} from 'src/infrastructure/drizzle/schema';

export type Conversation = typeof conversations.$inferSelect;
export type ConversationMessage = typeof conversationMessages.$inferSelect;
export type MessageAuthor = 'customer' | 'agent' | 'staff' | 'system';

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
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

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

  /** The agent passed the chat to the team: it waits in "Needs you". */
  async handOver(
    conversation: Pick<Conversation, 'id' | 'companyId'>,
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
        updatedAt: now,
      })
      .where(eq(conversations.id, conversation.id));
  }
}
