import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../companies/companies.schema';
import { stores } from '../commerce/stores/stores.schema';
import { customers } from '../customers/customers.schema';
import { users } from '../iam/users.schema';
import { messagingChannels } from './messaging-channels.schema';

/**
 * Something that came with a message. Files are copied to our own storage
 * as soon as they arrive, because the channel's links expire.
 */
export type ChatAttachment = {
  kind:
    | 'image'
    | 'video'
    | 'audio'
    | 'file'
    // A post, reel or link they shared.
    | 'share'
    // Their reply to one of the shop's stories, or a story naming it.
    | 'story_reply'
    | 'story_mention'
    // A photo that can be seen once, in the Instagram app only.
    | 'view_once'
    // Something the channel doesn't pass on.
    | 'unsupported'
    // They took the message back.
    | 'unsent';
  /** Our copy's address, and its key in the bucket. */
  url?: string | null;
  key?: string | null;
  contentType?: string | null;
  /** The channel's own link, until the copy is made. */
  sourceUrl?: string | null;
  /** The copy couldn't be made: expired, too big, or not a kind we keep. */
  failed?: boolean;
};

// One chat with one customer on one channel: the website chat or Instagram,
// WhatsApp later (workspace/docs/social-inbox/plan.md). The agent answers it
// until it hands over or someone takes over; Chats in the admin shows every
// one.
export const conversations = pgTable(
  'conversations',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    // 'web' (the storefront chat) | 'instagram'. WhatsApp joins later.
    channel: text('channel').notNull().default('web'),

    // The connected account a chat came in on, the customer's id there and
    // their @handle (without the @). Null for the website chat.
    channelId: uuid('channel_id').references(() => messagingChannels.id, {
      onDelete: 'set null',
    }),
    externalContactId: text('external_contact_id'),
    contactHandle: text('contact_handle'),

    // The website visitor's token, hashed (sha256). The browser holds the
    // token; it's the only way back into the chat.
    visitorTokenHash: text('visitor_token_hash'),

    // The customer, when known: signed in on the website, or matched later
    // from the contact details they give.
    customerId: uuid('customer_id').references(() => customers.id, {
      onDelete: 'set null',
    }),
    contactName: text('contact_name'),
    contactPhone: text('contact_phone'),
    contactEmail: text('contact_email'),

    // 'open' | 'closed'.
    status: text('status').notNull().default('open'),
    // Who's answering: 'agent' until it hands over or someone takes over,
    // then 'team'.
    handledBy: text('handled_by').notNull().default('agent'),
    assignedUserId: uuid('assigned_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    // Why the agent handed over, and its kind ('cant_answer' |
    // 'needs_person'), while the chat waits for the team.
    handoverReason: text('handover_reason'),
    handoverKind: text('handover_kind'),
    handedOverAt: timestamp('handed_over_at', { mode: 'date' }),
    // A handover still waiting after a few minutes: when the store was
    // emailed and when the agent told the customer the team will reply.
    // Each goes once per handover (workspace/docs/temi/handover-alerts.md).
    alertEmailedAt: timestamp('alert_emailed_at', { mode: 'date' }),
    quietReplyAt: timestamp('quiet_reply_at', { mode: 'date' }),

    // Where the chat started on the website, and the product in view
    // ("Help me choose").
    pageUrl: text('page_url'),
    productSlug: text('product_slug'),

    lastMessageAt: timestamp('last_message_at', { mode: 'date' })
      .notNull()
      .defaultNow(),
    // When the customer last wrote. On Instagram, by Meta's own clock: the
    // 24 hours to reply run from here (reply-window.ts).
    lastInboundAt: timestamp('last_inbound_at', { mode: 'date' }),
    // Customer messages the team hasn't seen.
    unreadCount: integer('unread_count').notNull().default(0),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    index('conversations_store_last_idx').on(
      t.companyId,
      t.storeId,
      t.lastMessageAt,
    ),
    uniqueIndex('conversations_visitor_token_unique').on(t.visitorTokenHash),
    index('conversations_customer_idx').on(t.customerId),
    // One chat per customer on a connected account.
    uniqueIndex('conversations_channel_contact_unique').on(
      t.channelId,
      t.externalContactId,
    ),
  ],
);

// Every message in a conversation, in order: the customer's, the agent's,
// the team's, and events (handed over, taken over).
export const conversationMessages = pgTable(
  'conversation_messages',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),

    // 'in' (from the customer) | 'out' (to the customer) | 'event'.
    direction: text('direction').notNull(),
    // 'customer' | 'agent' | 'staff' | 'system'.
    author: text('author').notNull(),
    body: text('body').notNull(),

    // The staff member who wrote it, for author 'staff'.
    sentByUserId: uuid('sent_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    // The agent turn (agent_logs) that wrote it, for author 'agent', or
    // that answered it, for 'customer' (domains/inbox/unanswered.ts).
    agentLogId: uuid('agent_log_id'),

    // The channel's own id for it. Once per chat, so a message Meta sends
    // again (it retries for up to 36 hours) is saved once, and one between
    // two connected accounts is saved for both.
    externalId: text('external_id'),
    // Photos, voice notes, story replies and the rest (attachments.ts).
    attachments: jsonb('attachments').$type<ChatAttachment[]>(),
    // For a reply on a channel we send to: 'sending' | 'sent' | 'failed',
    // and why it failed, in words for the team. Null on the website chat,
    // where the visitor's page reads the reply itself.
    deliveryStatus: text('delivery_status'),
    deliveryError: text('delivery_error'),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    index('conversation_messages_conversation_idx').on(
      t.conversationId,
      t.createdAt,
    ),
    uniqueIndex('conversation_messages_external_unique').on(
      t.externalId,
      t.conversationId,
    ),
  ],
);
