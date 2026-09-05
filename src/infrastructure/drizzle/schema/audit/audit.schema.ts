// src/modules/audit/schema.ts
import {
  pgTable,
  uuid,
  text,
  timestamp,
  varchar,
  jsonb,
  index,
} from 'drizzle-orm/pg-core';
import { users } from '../iam/users.schema';
import { adminUsers } from '../platform-content/platform-content.schema';
import { uuidv7 } from 'uuidv7';

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    timestamp: timestamp('timestamp').notNull().defaultNow(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),

    // Set only when the action was performed by support staff acting in
    // this user's account. userId stays the merchant — the change really
    // was made to their data and should read that way in their own audit
    // view — while this records who actually did it. Null for the normal
    // case of a user acting as themselves.
    //
    // References admin_users, not users: support staff are platform
    // operators with their own identity table, not members of the
    // merchant's company.
    actingAdminUserId: uuid('acting_admin_user_id').references(
      () => adminUsers.id,
      { onDelete: 'set null' },
    ),
    entity: text('entity').notNull(),
    entityId: uuid('entity_id'),
    action: text('action').notNull(),
    details: text('details'),
    changes: jsonb('changes'),
    ipAddress: varchar('ip_address', { length: 45 }),
    correlationId: uuid('correlation_id'),
  },
  (t) => [
    index('audit_logs_user_id_idx').on(t.userId),
    index('audit_logs_entity_idx').on(t.entity, t.entityId),
    index('audit_logs_timestamp_idx').on(t.timestamp),
    // "What has support done, and when" — the query the merchant-facing
    // session summary and any incident review both start from.
    index('audit_logs_acting_admin_idx').on(t.actingAdminUserId, t.timestamp),
  ],
);
