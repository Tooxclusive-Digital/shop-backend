import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  timestamp,
  index,
  uniqueIndex,
  check,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { products } from './products.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { stores } from '../commerce/stores/stores.schema';
import { orders } from '../commerce/orders/orders.schema';
import { services } from '../booking/services.schema';
import { appointments } from '../booking/appointments.schema';

/**
 * A customer's review of a product, or of a service they were booked for.
 *
 * Two ways in:
 * - From a review request (an email or link sent after a finished order
 *   or appointment): tied to that order or appointment, `verified`, and
 *   shown straight away.
 * - From the storefront's "Write a review" form: anyone can send one, so
 *   it is not verified and waits for the merchant to approve it.
 */
export const productReviews = pgTable(
  'product_reviews',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id').notNull(), // keep multi-tenant consistent

    // One of the two: a product, or a service (bookings).
    productId: uuid('product_id').references(() => products.id, {
      onDelete: 'cascade',
    }),
    serviceId: uuid('service_id').references(() => services.id, {
      onDelete: 'cascade',
    }),

    storeId: uuid('store_id').references(() => stores.id, {
      onDelete: 'set null',
    }),

    // Optional user linkage (nullable => guests allowed)
    userId: uuid('user_id'),

    authorName: text('author_name').notNull(),
    authorEmail: text('author_email').notNull(),

    rating: integer('rating').notNull(), // enforce 1..5 in DTO/service
    review: text('review').notNull(),

    /**
     * Written through a review request for a real order or appointment,
     * so the reviewer bought it. Never set from the open storefront form.
     */
    verified: boolean('verified').notNull().default(false),
    orderId: uuid('order_id').references(() => orders.id, {
      onDelete: 'set null',
    }),
    appointmentId: uuid('appointment_id').references(() => appointments.id, {
      onDelete: 'set null',
    }),

    // moderation
    isApproved: boolean('is_approved').notNull().default(true),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    moderatedByUserId: uuid('moderated_by_user_id'),
    moderatedAt: timestamp('moderated_at', { withTimezone: true }),
    moderationNote: text('moderation_note'),

    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    index('product_reviews_company_idx').on(t.companyId),
    index('product_reviews_product_idx').on(t.productId),
    index('product_reviews_service_idx').on(t.serviceId),
    index('product_reviews_created_idx').on(t.createdAt),
    index('product_reviews_approved_idx').on(t.isApproved),
    // One review per product per order, and one per appointment: a
    // request link opened twice edits the review rather than adding one.
    uniqueIndex('product_reviews_order_product_uq')
      .on(t.orderId, t.productId)
      .where(sql`${t.orderId} IS NOT NULL AND ${t.deletedAt} IS NULL`),
    uniqueIndex('product_reviews_appointment_uq')
      .on(t.appointmentId)
      .where(sql`${t.appointmentId} IS NOT NULL AND ${t.deletedAt} IS NULL`),
    check(
      'product_reviews_subject_chk',
      sql`${t.productId} IS NOT NULL OR ${t.serviceId} IS NOT NULL`,
    ),
  ],
);
