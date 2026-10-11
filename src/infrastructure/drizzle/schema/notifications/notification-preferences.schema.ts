import {
  pgTable,
  uuid,
  varchar,
  boolean,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { users } from '../iam/users.schema';
import { companies } from '../companies/companies.schema';
import { stores } from '../commerce/stores/stores.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';

/**
 * A person's choice for one notification category (orders, dispatch,
 * bookings, billing, news): email on or off, push on or off. No row means
 * the default (on), so nothing changes for anyone until they choose.
 */
export const userNotificationPreferences = pgTable(
  'user_notification_preferences',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    category: varchar('category', { length: 32 }).notNull(),

    email: boolean('email').notNull().default(true),
    push: boolean('push').notNull().default(true),

    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_user_notification_preferences_user_category').on(
      t.userId,
      t.category,
    ),
    index('idx_user_notification_preferences_company').on(t.companyId),
  ],
);

/**
 * Who else gets a store's emails (order paid, payment proof, quote and
 * booking requests, contact messages) besides the store's own email
 * address: a team member, or any address such as a shared orders inbox.
 */
export const storeNotificationRecipients = pgTable(
  'store_notification_recipients',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    /** A team member; their own preferences still apply. */
    userId: uuid('user_id').references(() => users.id, {
      onDelete: 'cascade',
    }),

    /** Or an address that isn't a SalesCenta login. */
    email: varchar('email', { length: 255 }),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_store_notification_recipients_store_user').on(
      t.storeId,
      t.userId,
    ),
    uniqueIndex('uq_store_notification_recipients_store_email').on(
      t.storeId,
      t.email,
    ),
    index('idx_store_notification_recipients_store').on(t.storeId),
  ],
);
