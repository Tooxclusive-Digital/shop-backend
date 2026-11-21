import {
  index,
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
import { assistantLogs } from './assistant-logs.schema';

// A change the AI Assistant proposed (workspace/docs/assistant-actions/
// plan.md, phase 2). The assistant only prepares it: the merchant sees it
// as a card with the rows before and after, and nothing changes until they
// press Confirm. Confirming runs it through the same service the admin
// page uses; undo restores the saved before-values.
//
// status: pending → confirmed | cancelled | expired | failed;
// confirmed → undone.
export const assistantActions = pgTable(
  'assistant_actions',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    // The person who asked; only they can confirm it.
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),

    // The turn that proposed it, from the signed turn context. The turn's
    // log row doesn't exist yet when the tool runs, so actions are found
    // by turn and linked to the log once the turn is saved.
    turnId: uuid('turn_id').notNull(),
    assistantLogId: uuid('assistant_log_id').references(
      () => assistantLogs.id,
      { onDelete: 'set null' },
    ),

    // price_change, stock_adjustment, product_copy, …
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    // What to do, as the confirm step reads it.
    params: jsonb('params').notNull(),
    // What the card shows: each row before → after, and any warnings.
    preview: jsonb('preview').notNull(),

    status: text('status').notNull().default('pending'),
    error: text('error'),
    // What confirming did (ids changed, the before-values undo restores).
    result: jsonb('result'),

    expiresAt: timestamp('expires_at', { mode: 'date' }).notNull(),
    confirmedAt: timestamp('confirmed_at', { mode: 'date' }),
    undoUntil: timestamp('undo_until', { mode: 'date' }),
    undoneAt: timestamp('undone_at', { mode: 'date' }),
    cancelledAt: timestamp('cancelled_at', { mode: 'date' }),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    index('assistant_actions_turn_idx').on(t.turnId),
    index('assistant_actions_log_idx').on(t.assistantLogId),
    index('assistant_actions_person_idx').on(
      t.companyId,
      t.userId,
      t.createdAt,
    ),
  ],
);
