import {
  pgTable,
  uuid,
  text,
  varchar,
  timestamp,
  index,
  uniqueIndex,
  check,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../companies/companies.schema';
import { stores } from '../commerce/stores/stores.schema';
import { orders } from '../commerce/orders/orders.schema';
import { appointments } from '../booking/appointments.schema';

/**
 * A request for a review, for one finished order or appointment.
 *
 * Its token is the link the customer opens to review what they bought,
 * and the only way a review becomes `verified`. Emailed a couple of days
 * after an order arrives or an appointment ends (when the merchant has
 * turned that on), or copied from the order by the merchant to send on
 * WhatsApp. One per order or appointment: the email and the copied link
 * are the same token.
 */
export const reviewRequests = pgTable(
  'review_requests',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id').references(() => stores.id, {
      onDelete: 'set null',
    }),

    orderId: uuid('order_id').references(() => orders.id, {
      onDelete: 'cascade',
    }),
    appointmentId: uuid('appointment_id').references(() => appointments.id, {
      onDelete: 'cascade',
    }),
    customerId: uuid('customer_id'),

    // Who the reviews will be signed as.
    name: text('name'),
    email: text('email'),

    // Random, URL-safe; looked up directly like a cart recovery token.
    token: varchar('token', { length: 64 }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),

    // When the email went out; null for a link the merchant copied.
    emailedAt: timestamp('emailed_at', { withTimezone: true }),
    // When every item on it had a review.
    completedAt: timestamp('completed_at', { withTimezone: true }),

    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('review_requests_token_uq').on(t.token),
    uniqueIndex('review_requests_order_uq')
      .on(t.orderId)
      .where(sql`${t.orderId} IS NOT NULL`),
    uniqueIndex('review_requests_appointment_uq')
      .on(t.appointmentId)
      .where(sql`${t.appointmentId} IS NOT NULL`),
    index('review_requests_company_idx').on(t.companyId, t.createdAt),
    check(
      'review_requests_subject_chk',
      sql`${t.orderId} IS NOT NULL OR ${t.appointmentId} IS NOT NULL`,
    ),
  ],
);
