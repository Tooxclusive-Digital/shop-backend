import {
  index,
  integer,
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
import { inventoryLocations } from '../inventory/inventory-locations.schema';
import { stores } from '../stores/stores.schema';
import { orders } from './orders.schema';

export type DeliveryStatus =
  | 'waiting'
  | 'ready'
  | 'out'
  | 'delivered'
  | 'failed'
  | 'cancelled';

/** Who carries it: the store's own riders, or a courier such as GIG. */
export type DeliveryCarrier = 'rider' | 'courier';

export type DeliveryFailedReason =
  | 'not_home'
  | 'wrong_address'
  | 'refused'
  | 'unreachable'
  | 'other';

/**
 * An order taken to the customer by the company's own riders. One per
 * order. Failed attempts and every other step are in order_events.
 */
export const orderDeliveries = pgTable(
  'order_deliveries',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),

    // Where it leaves from: the order's ship-from location.
    locationId: uuid('location_id').references(() => inventoryLocations.id, {
      onDelete: 'set null',
    }),

    status: varchar('status', { length: 16 })
      .notNull()
      .default('waiting')
      .$type<DeliveryStatus>(),

    // Packed: the dispatch was confirmed, or the order fulfilled directly.
    packedAt: timestamp('packed_at', { withTimezone: true }),

    assignedUserId: uuid('assigned_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    // A rider with no account, named by the office that gave it to them.
    // Set only while assignedUserId is null. For a courier, the courier's
    // name ("GIG Logistics"), so the office runs it like a named rider.
    riderName: text('rider_name'),

    // A courier rather than one of the store's riders
    // (docs/deliveries/tracking.md). courier is the key (gig, fez,
    // redstar, dhl, other), courierName the name typed for Other, and
    // courierRef the courier's own tracking or waybill number. Cleared,
    // with the rider, when the delivery goes back in the queue.
    carriedBy: varchar('carried_by', { length: 16 })
      .notNull()
      .default('rider')
      .$type<DeliveryCarrier>(),
    courier: varchar('courier', { length: 32 }),
    courierName: text('courier_name'),
    courierRef: text('courier_ref'),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    outAt: timestamp('out_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    deliveredByUserId: uuid('delivered_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),

    // The customer's code, hashed. Staff never see it.
    codeHash: text('code_hash'),
    codeAttempts: integer('code_attempts').notNull().default(0),
    codeSentAt: timestamp('code_sent_at', { withTimezone: true }),

    // code: the customer's code. fallback: no code, a photo and who took
    // it (flagged). photo: the store asks for a photo. tap: Delivered.
    // customer: the shopper pressed "I've got it".
    verifiedBy: varchar('verified_by', { length: 16 }).$type<
      'code' | 'fallback' | 'photo' | 'tap' | 'customer'
    >(),
    receiverName: text('receiver_name'),
    proofPhotoKey: text('proof_photo_key'),
    // A delivery without the code, until a manager has looked at it.
    flaggedAt: timestamp('flagged_at', { withTimezone: true }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),

    failedReason: varchar('failed_reason', {
      length: 32,
    }).$type<DeliveryFailedReason>(),
    failedAt: timestamp('failed_at', { withTimezone: true }),
    failedCount: integer('failed_count').notNull().default(0),

    note: text('note'),

    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('order_deliveries_order_uq').on(t.orderId),
    index('order_deliveries_company_status_idx').on(t.companyId, t.status),
    index('order_deliveries_location_status_idx').on(
      t.companyId,
      t.locationId,
      t.status,
    ),
    index('order_deliveries_assigned_idx').on(t.assignedUserId, t.status),
  ],
);
