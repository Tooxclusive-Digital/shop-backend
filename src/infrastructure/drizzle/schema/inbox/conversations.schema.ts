import {
  index,
  integer,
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

// One chat with one customer on one channel: the website chat now,
// Instagram and WhatsApp later (workspace/docs/social-inbox/plan.md). The
// agent answers it until it hands over or someone takes over; Chats in the
// admin shows every one.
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

    // 'web' (the storefront chat). Instagram and WhatsApp join later.
    channel: text('channel').notNull().default('web'),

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
    // The agent turn that wrote it (agent_logs), for author 'agent'.
    agentLogId: uuid('agent_log_id'),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    index('conversation_messages_conversation_idx').on(
      t.conversationId,
      t.createdAt,
    ),
  ],
);
