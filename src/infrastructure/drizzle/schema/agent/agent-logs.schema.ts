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

    model: text('model').notNull(),
    latencyMs: integer('latency_ms'),

    rating: text('rating'), // 'good' | 'bad' | null
    ratedBy: uuid('rated_by'),
    ratedAt: timestamp('rated_at', { mode: 'date' }),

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
