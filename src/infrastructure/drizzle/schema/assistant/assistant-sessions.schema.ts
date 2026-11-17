import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../companies/companies.schema';
import { stores } from '../commerce/stores/stores.schema';
import { users } from '../iam/users.schema';

// One AI Assistant chat: a person's conversation in one store. Its turns
// are the assistant_logs rows pointing at it. Titled by its first question.
// Chats idle for 90 days are deleted (AssistantSessionCronService); their
// logs stay, unlinked, for review.
export const assistantSessions = pgTable(
  'assistant_sessions',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),

    title: text('title').notNull(),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    // The last turn: orders the list, and starts the 90 days.
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    index('assistant_sessions_person_idx').on(
      t.companyId,
      t.storeId,
      t.userId,
      t.updatedAt,
    ),
    index('assistant_sessions_updated_idx').on(t.updatedAt),
  ],
);
