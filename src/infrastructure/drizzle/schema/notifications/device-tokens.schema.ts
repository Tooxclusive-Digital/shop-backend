import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { users } from '../iam/users.schema';
import { companies } from '../companies/companies.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';

export const deviceTokens = pgTable(
  'device_tokens',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    // Expo push token, e.g. ExponentPushToken[xxxxxxxx]. Expo's service
    // fans out to APNs/FCM for us, so one token format covers both
    // platforms.
    token: varchar('token', { length: 255 }).notNull(),

    platform: varchar('platform', { length: 10 }).notNull(), // ios | android

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    lastUsedAt: timestamp('last_used_at', { mode: 'date' })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // A device's token is unique globally — if the same device is later
    // used by a different user, the row is reassigned rather than
    // duplicated, so a sign-out/sign-in never leaves the previous user
    // receiving that device's pushes.
    uniqueIndex('uq_device_tokens_token').on(table.token),
    index('idx_device_tokens_user_id').on(table.userId),
    index('idx_device_tokens_company_id').on(table.companyId),
  ],
);
