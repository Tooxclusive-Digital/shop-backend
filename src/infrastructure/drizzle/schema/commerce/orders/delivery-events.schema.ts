import {
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../../companies/companies.schema';
import { orderDeliveries } from './order-deliveries.schema';

/**
 * A step a shopper sees on the Track page. Packed, out, in transit, out
 * for delivery, delivered, failed, returned, or a note.
 */
export type DeliveryStep =
  | 'packed'
  | 'out'
  | 'in_transit'
  | 'out_for_delivery'
  | 'delivered'
  | 'failed'
  | 'returned'
  | 'note';

/** Who wrote the step. */
export type DeliveryStepSource =
  | 'rider'
  | 'office'
  | 'customer'
  | 'courier'
  | 'system';

/**
 * A delivery's timeline, as the shopper sees it on the Track page and the
 * order page (docs/deliveries/tracking.md). Written by riders' and the
 * office's taps, the shopper's "I've got it", and later by couriers'
 * updates, so the pages read one list whoever carries the order. The
 * admin's history stays in order_events.
 */
export const deliveryEvents = pgTable(
  'delivery_events',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    deliveryId: uuid('delivery_id')
      .notNull()
      .references(() => orderDeliveries.id, { onDelete: 'cascade' }),

    step: varchar('step', { length: 24 }).notNull().$type<DeliveryStep>(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),

    // Out: who carries it ("Tunde", "GIG Logistics"). A courier's own
    // words for its updates ("Arrived at Abuja hub").
    text: text('text'),
    // A city or hub, for courier updates.
    place: text('place'),
    // Anything else: a failed attempt's reason, the courier's number.
    meta: jsonb('meta').$type<Record<string, unknown>>(),

    source: varchar('source', { length: 16 })
      .notNull()
      .$type<DeliveryStepSource>(),
    // A courier's id for its update, so the same update arriving twice is
    // kept once.
    sourceRef: text('source_ref'),

    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('delivery_events_delivery_at_idx').on(t.deliveryId, t.at),
    uniqueIndex('delivery_events_source_ref_uq').on(
      t.deliveryId,
      t.source,
      t.sourceRef,
    ),
  ],
);
