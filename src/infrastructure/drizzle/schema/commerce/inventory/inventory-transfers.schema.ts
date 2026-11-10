import {
  pgTable,
  uuid,
  text,
  timestamp,
  index,
  boolean,
} from 'drizzle-orm/pg-core';
import { inventoryLocations } from './inventory-locations.schema';
import { companies } from '../../companies/companies.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';

export const inventoryTransfers = pgTable(
  'inventory_transfers',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    fromLocationId: uuid('from_location_id')
      .notNull()
      .references(() => inventoryLocations.id, { onDelete: 'restrict' }),

    toLocationId: uuid('to_location_id')
      .notNull()
      .references(() => inventoryLocations.id, { onDelete: 'restrict' }),

    // Optional human-readable transfer code shown in admin UI
    reference: text('reference'), // e.g. "TRF-2025-0001"

    // The steps, each recorded by the side that does it
    // (docs/transfers/plan.md):
    //   requested          a Sales Lead asked for stock; the origin accepts
    //                      (-> pending) or declines (-> cancelled)
    //   pending            a draft at the origin (shown as "Draft")
    //   in_transit         dispatched: the stock has left the origin
    //   partially_received some received, or settled, but not everything
    //   completed          everything dispatched is received or settled
    //                      (shown as "Received")
    //   cancelled          cancelled, declined, or recalled
    status: text('status').notNull().default('pending'),

    notes: text('notes'),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { mode: 'date' }),

    // Who did each step, and when. User ids without a foreign key, like
    // order_events.actor_user_id: the record outlives the account.
    requestedBy: uuid('requested_by'),
    requestedAt: timestamp('requested_at', { mode: 'date' }),
    dispatchedBy: uuid('dispatched_by'),
    dispatchedAt: timestamp('dispatched_at', { mode: 'date' }),
    // The receipt that settled it (completedAt is when).
    receivedBy: uuid('received_by'),
    cancelledBy: uuid('cancelled_by'),
    cancelledAt: timestamp('cancelled_at', { mode: 'date' }),
    cancelReason: text('cancel_reason'),

    // Whether the stock has left the origin. Set at dispatch. False on
    // transfers marked in transit before dispatch moved stock (they moved
    // it only on completion): receiving one of those takes it from the
    // origin first.
    stockOut: boolean('stock_out').notNull().default(false),
  },
  (table) => [
    index('idx_inventory_transfers_company_id').on(table.companyId),
    index('idx_inventory_transfers_from_location_id').on(table.fromLocationId),
    index('idx_inventory_transfers_to_location_id').on(table.toLocationId),
    index('idx_inventory_transfers_status').on(table.status),
  ],
);
