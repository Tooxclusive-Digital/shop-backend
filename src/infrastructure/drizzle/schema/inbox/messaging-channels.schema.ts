import { sql } from 'drizzle-orm';
import {
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../companies/companies.schema';
import { stores } from '../commerce/stores/stores.schema';
import { users } from '../iam/users.schema';

// An account a store has connected to Chats: its Instagram professional
// account, WhatsApp later (workspace/docs/social-inbox/instagram.md). An
// account belongs to one store, and a store has one of each kind, while
// connected. Disconnecting keeps the row, since its chats point at it, and
// connecting the same account to the same store again brings it back.
export const messagingChannels = pgTable(
  'messaging_channels',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    // 'instagram'.
    kind: text('kind').notNull(),
    // The Instagram account's id: webhooks name it, and we send as it.
    externalAccountId: text('external_account_id').notNull(),
    // The merchant's business portfolio on Meta.
    externalBusinessId: text('external_business_id'),
    username: text('username'),
    name: text('name'),
    // Our own copy: Meta's links expire.
    pictureUrl: text('picture_url'),

    // The access token, encrypted (secret-box.ts). Null once disconnected.
    tokenEnc: text('token_enc'),
    // Null for a token that doesn't expire, which is what ours are.
    tokenExpiresAt: timestamp('token_expires_at', { mode: 'date' }),

    // 'connected' | 'needs_reconnect' (Meta refused the token) |
    // 'disconnected'.
    status: text('status').notNull().default('connected'),
    connectedByUserId: uuid('connected_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    connectedAt: timestamp('connected_at', { mode: 'date' })
      .notNull()
      .defaultNow(),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    index('messaging_channels_store_idx').on(t.companyId, t.storeId),
    uniqueIndex('messaging_channels_account_live_unique')
      .on(t.kind, t.externalAccountId)
      .where(sql`${t.status} <> 'disconnected'`),
    uniqueIndex('messaging_channels_store_live_unique')
      .on(t.storeId, t.kind)
      .where(sql`${t.status} <> 'disconnected'`),
  ],
);
