import {
  pgTable,
  uuid,
  varchar,
  text,
  boolean,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { users } from '../iam/users.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';

/**
 * A sign-in account at another provider (Apple, Google) linked to a user.
 *
 * Keyed by the provider's own user ID (`subject`, the ID token's `sub`),
 * not by email: Apple's "Hide My Email" gives a relay address that never
 * matches an existing account, and an Apple or Google account's email can
 * change. See docs/apple-sign-in/plan.md.
 */
export const userIdentities = pgTable(
  'user_identities',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),

    provider: varchar('provider', { length: 20 })
      .$type<'apple' | 'google'>()
      .notNull(),

    subject: varchar('subject', { length: 255 }).notNull(),

    /** The email the provider gave, as given (an Apple relay address when hidden). */
    email: varchar('email', { length: 255 }),

    isPrivateEmail: boolean('is_private_email').notNull().default(false),

    /**
     * Apple only: the refresh token from exchanging the sign-in code, kept
     * so the account's Apple tokens can be revoked when it's deleted. Stored
     * as is: it's useless without SalesCenta's Apple private key, which only
     * lives in the environment.
     */
    refreshToken: text('refresh_token'),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    lastUsedAt: timestamp('last_used_at', { mode: 'date' }),
  },
  (table) => [
    uniqueIndex('uq_user_identities_provider_subject').on(
      table.provider,
      table.subject,
    ),
    index('idx_user_identities_user_id').on(table.userId),
  ],
);
