import {
  index,
  pgTable,
  text,
  timestamp,
  uuid,
  integer,
  bigint,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { returns } from './returns.schema';
import { orderItems } from './order-items.schema';
import { inventoryLocations } from '../inventory/inventory-locations.schema';

/**
 * One row per order line included in a return. Quantity-tracked so a
 * partial return of a 5-quantity line is representable — the point of
 * having a Return object instead of a flat refund record.
 */
export const returnItems = pgTable(
  'return_items',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    returnId: uuid('return_id')
      .notNull()
      .references(() => returns.id, { onDelete: 'cascade' }),

    orderItemId: uuid('order_item_id')
      .notNull()
      .references(() => orderItems.id, { onDelete: 'cascade' }),

    quantity: integer('quantity').notNull(),

    // Per-line reason — overrides the return's top-level reason when
    // present. Set at request time, alongside quantity.
    reason: text('reason'),

    // The next four columns are all null while the return is
    // 'requested' — they're only meaningful once processReturn() runs.
    disposition: text('disposition').$type<
      'restocked' | 'missing' | 'discarded' | 'other'
    >(),
    // Only meaningful when disposition = 'restocked'.
    restockLocationId: uuid('restock_location_id').references(
      () => inventoryLocations.id,
      { onDelete: 'set null' },
    ),
    // 'exchange' is reserved for Phase 3 (exchange_items) — this phase
    // only ever writes 'refund' or 'none'.
    resolution: text('resolution').$type<'refund' | 'exchange' | 'none'>(),
    // This line's share of the refund, only set when resolution = 'refund'.
    refundAmountMinor: bigint('refund_amount_minor', { mode: 'number' }),

    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('return_items_return_idx').on(t.returnId),
    index('return_items_order_item_idx').on(t.orderItemId),
  ],
);
