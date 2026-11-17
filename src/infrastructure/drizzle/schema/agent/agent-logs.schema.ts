import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../companies/companies.schema';
import { stores } from '../commerce/stores/stores.schema';
import { users } from '../iam/users.schema';
import { customers } from '../customers/customers.schema';

// One row per agent turn: what the customer said, what the agent said back,
// and every tool it called on the way. In the admin's "Try" chat the
// customer is played by a staff member (userId), either as a guest or as
// one of the store's customers (customerId).
export const agentLogs = pgTable(
  'agent_logs',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    // The thread the turn belongs to.
    conversationId: uuid('conversation_id').notNull(),

    // 'try' for the admin's test chat. Real channels come later.
    channel: text('channel').notNull().default('try'),

    // The staff member playing the customer in a Try chat.
    userId: uuid('user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    // The customer the turn was for. Null is a guest.
    customerId: uuid('customer_id').references(() => customers.id, {
      onDelete: 'set null',
    }),

    customerMessage: text('customer_message').notNull(),
    agentReply: text('agent_reply').notNull(),

    // Array<{ name: string; args: Record<string, unknown>; result: unknown }> | null
    toolCalls: jsonb('tool_calls'),

    // Why the agent passed the chat to a person, when it did.
    handoverReason: text('handover_reason'),
    // 'cant_answer': it couldn't answer from its tools or the shop's rules,
    // a gap the merchant can teach it on Train. 'needs_person': a
    // complaint, refund, payment problem or a request for a person, which
    // only someone at the shop can deal with. Null without a handover.
    handoverKind: text('handover_kind'),

    model: text('model').notNull(),
    latencyMs: integer('latency_ms'),

    rating: text('rating'), // 'good' | 'bad' | null
    ratedBy: uuid('rated_by'),
    ratedAt: timestamp('rated_at', { mode: 'date' }),

    // When a question it couldn't answer, or a reply rated bad, was dealt
    // with on Train: taught (the answer went into what it should know) or
    // skipped. It then leaves the list.
    resolvedAt: timestamp('resolved_at', { mode: 'date' }),
    resolvedBy: uuid('resolved_by'),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    index('agent_logs_store_created_idx').on(
      t.companyId,
      t.storeId,
      t.createdAt,
    ),
    index('agent_logs_conversation_idx').on(t.conversationId, t.createdAt),
  ],
);
