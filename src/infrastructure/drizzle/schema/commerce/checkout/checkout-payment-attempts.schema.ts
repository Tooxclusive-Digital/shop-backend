import {
  pgTable,
  uuid,
  varchar,
  text,
  bigint,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { companies } from '../../companies/companies.schema';
import { stores } from '../stores/stores.schema';
import { orders } from '../orders/orders.schema';
import { checkouts } from './checkouts.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';

/**
 * One row per gateway transaction started for a checkout. A card checkout
 * has no order until one of these is paid; the webhook, the shopper's
 * browser and the reconcile sweep all confirm through it.
 *
 * status:
 * - open: started, not known to be paid
 * - paid: produced the order (orderId)
 * - superseded: the checkout total changed and a newer attempt replaced it
 * - duplicate: paid after another attempt had already produced the order
 *   (orderId is that order); the merchant refunds it
 * - needs_review: paid, but couldn't become an order automatically
 */
export const checkoutPaymentAttempts = pgTable(
  'checkout_payment_attempts',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    checkoutId: uuid('checkout_id')
      .notNull()
      .references(() => checkouts.id, { onDelete: 'cascade' }),

    provider: varchar('provider', { length: 16 }).notNull(),
    reference: varchar('reference', { length: 64 }).notNull(),
    accessCode: text('access_code'),

    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    currency: varchar('currency', { length: 8 }).notNull(),

    status: varchar('status', { length: 16 })
      .notNull()
      .default('open')
      .$type<'open' | 'paid' | 'superseded' | 'duplicate' | 'needs_review'>(),

    orderId: uuid('order_id').references(() => orders.id, {
      onDelete: 'set null',
    }),

    paidAt: timestamp('paid_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('checkout_payment_attempts_provider_ref_uq').on(
      t.provider,
      t.reference,
    ),
    index('checkout_payment_attempts_checkout_idx').on(
      t.companyId,
      t.checkoutId,
    ),
    // The reconcile sweep: open attempts by age.
    index('checkout_payment_attempts_status_created_idx').on(
      t.status,
      t.createdAt,
    ),
  ],
);
