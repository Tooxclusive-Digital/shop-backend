import {
  pgTable,
  uuid,
  text,
  varchar,
  bigint,
  integer,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../../companies/companies.schema';
import { stores } from '../../commerce/stores/stores.schema';

export const paymentLinks = pgTable(
  'payment_links',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    token: varchar('token', { length: 32 }).notNull(),

    // Human-quotable reference for support conversations, receipts, and the
    // pending-bank-transfer flow — same "SUB-XXXX_XXXXXXX" style already
    // used for subscription/topup billing references, not the internal
    // token/uuid (unfit to read out over WhatsApp/phone).
    reference: varchar('reference', { length: 32 }).notNull(),

    title: text('title').notNull(),
    description: text('description'),

    currency: varchar('currency', { length: 8 }).notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),

    status: varchar('status', { length: 16 })
      .notNull()
      .default('active')
      .$type<'active' | 'inactive'>(),

    maxUses: integer('max_uses'),
    usedCount: integer('used_count').notNull().default(0),

    expiresAt: timestamp('expires_at', { withTimezone: true }),

    createdByUserId: uuid('created_by_user_id'),

    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('payment_links_token_uq').on(t.token),
    uniqueIndex('payment_links_reference_uq').on(t.reference),
    index('payment_links_company_idx').on(t.companyId),
    index('payment_links_store_idx').on(t.storeId),
  ],
);
