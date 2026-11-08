import {
  pgTable,
  uuid,
  text,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { users } from '../iam/users.schema';
import { companies } from '../companies/companies.schema';
import { adminUsers } from '../platform-content/platform-content.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';

/**
 * A merchant's consent for support staff to act inside their account.
 *
 * Per-incident, not standing: one grant covers one job. The merchant
 * approves a specific request with a stated reason, support gets a
 * bounded session, and it closes. Needing to ask again is the point —
 * it keeps the number of entries proportional to the number of times a
 * merchant actually asked for help.
 *
 * Two clocks, deliberately different:
 * - consentExpiresAt: how long the merchant has to click Approve. Long
 *   (7 days), because merchants are slow and inconsistent, and a dead
 *   link means support has to email them all over again.
 * - sessionExpiresAt: how long support can work once approved. 7 days,
 *   because setting up a store takes days of work; the merchant can end it
 *   at any time.
 *
 * Nothing here grants access by itself — an active grant is what the
 * impersonation token endpoint requires before it will mint anything.
 */
export const supportAccessGrants = pgTable(
  'support_access_grants',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    /** The merchant user whose account this grants access to. */
    merchantUserId: uuid('merchant_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),

    /** The support operator who asked. Never null: an unattributed grant
     *  would defeat the point of the audit trail this feeds. */
    requestedByAdminUserId: uuid('requested_by_admin_user_id')
      .notNull()
      .references(() => adminUsers.id, { onDelete: 'restrict' }),

    /** Shown to the merchant in the consent email, so they approve a
     *  specific job rather than a blank cheque. */
    reason: text('reason').notNull(),

    /** SHA-256 of the consent link's token. Hashed rather than stored raw
     *  (unlike password_reset_tokens, which predates this): anyone with
     *  read access to this table would otherwise hold a live consent link
     *  for every pending request. */
    tokenHash: text('token_hash').notNull(),

    consentExpiresAt: timestamp('consent_expires_at', {
      mode: 'date',
    }).notNull(),

    /** Null until the merchant approves. */
    consentedAt: timestamp('consented_at', { mode: 'date' }),

    /** Set on approval to consentedAt + 7 days. Support may resume freely
     *  within this window without emailing the merchant again. */
    sessionExpiresAt: timestamp('session_expires_at', { mode: 'date' }),

    /** Set when the merchant denies, or revokes an approved grant. Both
     *  end the grant; deniedAt distinguishes "never wanted this" from
     *  "changed their mind", which is worth knowing. */
    deniedAt: timestamp('denied_at', { mode: 'date' }),
    revokedAt: timestamp('revoked_at', { mode: 'date' }),

    lastResumedAt: timestamp('last_resumed_at', { mode: 'date' }),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_support_access_grants_token_hash').on(t.tokenHash),
    // "Does this company have a live grant right now?" — the check the
    // token endpoint and the merchant's banner both make.
    index('idx_support_access_grants_company').on(t.companyId, t.createdAt),
    index('idx_support_access_grants_merchant').on(t.merchantUserId),
  ],
);
