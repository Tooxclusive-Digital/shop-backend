import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../../companies/companies.schema';
import { users } from '../../iam/users.schema';

/**
 * Another product a company has allowed to act on its staff, starting
 * with CentaHR (workspace/docs/unification/phase-2-api.md). One live
 * connection per company and product: connecting again revokes the old
 * key. Only the key's hash is kept.
 */
export const integrationConnections = pgTable(
  'integration_connections',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    /** The product, by its client ID: 'centahr'. */
    clientId: varchar('client_id', { length: 40 }).notNull(),
    /** sha256 of the connection key, hex. */
    keyHash: varchar('key_hash', { length: 64 }).notNull(),
    /** The key's first characters, to tell keys apart in logs. */
    keyPrefix: varchar('key_prefix', { length: 16 }).notNull(),
    /** The owner who chose Allow. */
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedByUserId: uuid('revoked_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
  },
  (t) => [
    uniqueIndex('uq_integration_connections_key_hash').on(t.keyHash),
    uniqueIndex('uq_integration_connections_live')
      .on(t.companyId, t.clientId)
      .where(sql`${t.revokedAt} IS NULL`),
  ],
);

/**
 * The one-time code an owner's Allow hands back to the product, traded
 * for a connection key within 10 minutes. Only its hash is kept.
 */
export const integrationAuthCodes = pgTable(
  'integration_auth_codes',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),
    codeHash: varchar('code_hash', { length: 64 }).notNull(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    clientId: varchar('client_id', { length: 40 }).notNull(),
    redirectUri: text('redirect_uri').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex('uq_integration_auth_codes_code_hash').on(t.codeHash)],
);

/**
 * The answer given to each write a product sent with an Idempotency-Key,
 * so a retry gets the same answer without the work being done twice.
 * Scoped to the company, not the key: a change held while the owner
 * reconnects comes back under the new key with its old Idempotency-Key.
 * Kept 45 days (the product may hold a change for 30).
 */
export const integrationIdempotencyKeys = pgTable(
  'integration_idempotency_keys',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    clientId: varchar('client_id', { length: 40 }).notNull(),
    key: varchar('key', { length: 100 }).notNull(),
    /** "POST /staff", for spotting a key reused for another call. */
    request: varchar('request', { length: 200 }).notNull(),
    status: integer('status').notNull(),
    body: jsonb('body'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_integration_idempotency_key').on(
      t.companyId,
      t.clientId,
      t.key,
    ),
    index('idx_integration_idempotency_created_at').on(t.createdAt),
  ],
);
