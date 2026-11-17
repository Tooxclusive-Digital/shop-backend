import {
  boolean,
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

// The customer-facing sales agent ("Temi" until the merchant renames it),
// set up once per store. The row is created when the merchant finishes
// setup, so there's no default persona: they always choose one.
export const agentSettings = pgTable(
  'agent_settings',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    name: text('name').notNull().default('Temi'),

    // 'woman' | 'man' | 'assistant'. Picks the face and how the admin
    // refers to the agent; it never changes what the agent says.
    persona: text('persona').notNull(),

    // An uploaded face. Null uses the preset for the persona.
    avatarUrl: text('avatar_url'),

    // 'warm' | 'formal'
    tone: text('tone').notNull().default('warm'),

    // How the agent talks, in the merchant's own words (their brand voice),
    // on top of the tone. Empty is none.
    voice: text('voice').notNull().default(''),

    // The first message, in the merchant's own words. Null lets the agent
    // write it.
    greeting: text('greeting'),

    // How the agent refers to the shop's people: "the team", "my boss",
    // "the owner" or a name, as in "I'll check with my boss".
    ownerReference: text('owner_reference').notNull().default('the team'),

    // The merchant's own words: returns, delivery times, payment, FAQs.
    // The store has nowhere else to keep its policies yet.
    knowledge: text('knowledge').notNull().default(''),

    // Where the agent answers: 'web' | 'instagram' | 'facebook' |
    // 'whatsapp'. None until the merchant switches one on (Tyler,
    // 2026-11-17): a store goes live when its owner chooses, after trying
    // the agent.
    channels: text('channels').array().notNull().default([]),

    // The "[name] is answering" switch: paused, the agent replies nowhere
    // and every chat waits for the team.
    paused: boolean('paused').notNull().default(false),

    // How it sells: switches read with their defaults (AGENT_SELLING_DEFAULTS),
    // so a new switch needs no migration.
    selling: jsonb('selling')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),

    // AI credits the agent may spend in a day once it talks to customers.
    // Null is no limit. Trying it in the admin is free.
    dailyCreditLimit: integer('daily_credit_limit'),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('agent_settings_store_unique').on(t.storeId)],
);
