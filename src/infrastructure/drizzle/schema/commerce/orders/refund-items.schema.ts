import {
  index,
  pgTable,
  uuid,
  integer,
  bigint,
  timestamp,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { refunds } from './refunds.schema';
import { orderItems } from './order-items.schema';

/** Line-item detail for a refund — which order line, how many units. */
export const refundItems = pgTable(
  'refund_items',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    refundId: uuid('refund_id')
      .notNull()
      .references(() => refunds.id, { onDelete: 'cascade' }),

    orderItemId: uuid('order_item_id')
      .notNull()
      .references(() => orderItems.id, { onDelete: 'cascade' }),

    quantity: integer('quantity').notNull(),

    // This line's share of refunds.amountMinor — the two must sum to
    // the parent refund's total (enforced in RefundsService, not here).
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),

    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('refund_items_refund_idx').on(t.refundId),
    index('refund_items_order_item_idx').on(t.orderItemId),
  ],
);
