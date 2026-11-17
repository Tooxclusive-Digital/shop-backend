import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { companies } from '../companies/companies.schema';
import { stores } from '../commerce/stores/stores.schema';
import { users } from '../iam/users.schema';
import { assistantSessions } from './assistant-sessions.schema';

// One row per Zuri (AI assistant) question/answer turn. Captures full
// tool-call detail (name/args/result), not just the final prose reply, so a
// future OpenAI fine-tuning export can reconstruct the real conversation
// including tool turns. rating/reviewedBy/reviewedAt are unused until a
// developer-only review UI ships — added now so that UI needs no migration.
export const assistantLogs = pgTable(
  'assistant_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),

    // The chat this turn belongs to. Kept when the chat expires (set
    // null), so the log still serves review and good examples.
    sessionId: uuid('session_id').references(() => assistantSessions.id, {
      onDelete: 'set null',
    }),

    userMessage: text('user_message').notNull(),
    assistantReply: text('assistant_reply').notNull(),

    // Array<{ name: string; args: Record<string, unknown>; result: unknown }> | null
    toolCalls: jsonb('tool_calls'),

    model: text('model').notNull(),
    latencyMs: integer('latency_ms'),

    rating: text('rating'), // 'good' | 'bad' | null
    reviewedBy: uuid('reviewed_by'),
    reviewedAt: timestamp('reviewed_at', { mode: 'date' }),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    index('assistant_logs_company_created_idx').on(t.companyId, t.createdAt),
    index('assistant_logs_company_store_idx').on(t.companyId, t.storeId),
    index('assistant_logs_session_idx').on(t.sessionId, t.createdAt),
  ],
);
