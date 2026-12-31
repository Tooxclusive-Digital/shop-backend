import {
  pgTable,
  uuid,
  varchar,
  text,
  jsonb,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../companies/companies.schema';
import { stores } from '../commerce/stores/stores.schema';
import { users } from '../iam/users.schema';
import { deals } from '../pipeline/pipeline.schema';

/**
 * How one store has set one automation. No row means its defaults
 * (automation-rules.ts), so a new automation needs no backfill.
 */
export const automationRules = pgTable(
  'automation_rules',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    rule: varchar('rule', { length: 20 }).notNull(),
    // 'auto' does it by itself, 'ask' leaves it for a person, 'off'.
    mode: varchar('mode', { length: 8 }).notNull(),
    config: jsonb('config')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),

    updatedByUserId: uuid('updated_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [uniqueIndex('automation_rules_store_rule_uq').on(t.storeId, t.rule)],
);

/**
 * What an automation did, or what a person did with something it put in
 * front of them. What is waiting is never stored: it is read from the
 * quotes, deals, orders and invoices themselves, less what has a row
 * here, so an answered quote or a paid invoice drops off by itself.
 */
export const automationActions = pgTable(
  'automation_actions',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    rule: varchar('rule', { length: 20 }).notNull(),
    /** The quote, deal, order, invoice or store it was about. */
    subjectId: uuid('subject_id').notNull(),
    /** Which of the automation's messages: 'first', 'second', 'thanks'. */
    step: varchar('step', { length: 16 }).notNull(),

    // One per message and subject. Written before an email goes, so two
    // sweeps can't send the same one twice.
    dedupeKey: varchar('dedupe_key', { length: 120 }).notNull(),

    // 'sending' while an email is on its way; 'done', 'skipped' or
    // 'failed' after.
    status: varchar('status', { length: 10 }).notNull(),
    /** 'email', 'whatsapp', or null for something that isn't a message. */
    channel: varchar('channel', { length: 10 }),

    dealId: uuid('deal_id').references(() => deals.id, {
      onDelete: 'set null',
    }),
    /** Who it was for, for the record of what it did. */
    name: text('name'),
    message: text('message'),
    // What undoing it needs, and the reason a send failed.
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),

    /** Null when it did it by itself. */
    byUserId: uuid('by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('automation_actions_dedupe_uq').on(t.storeId, t.dedupeKey),
    index('automation_actions_subject_idx').on(t.rule, t.subjectId),
    index('automation_actions_store_created_idx').on(t.storeId, t.createdAt),
  ],
);
