import { index, pgTable, uuid, integer, timestamp } from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { returnItems } from './return-items.schema';

/**
 * Phase 3 of the returns/exchanges plan (docs/pos-gaps/refund-plan.md) —
 * what the customer gets instead, for a return_item whose resolution is
 * 'exchange'. Resolving one creates a genuinely new order via
 * ManualOrdersService.createManualOrder (this codebase has no
 * FulfillmentOrder/hold-state abstraction to attach an exchange to the
 * same order the way Shopify does — see the plan's "What Shopify has
 * that we don't" table) rather than a sub-order on the original order.
 */
export const exchangeItems = pgTable(
  'exchange_items',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    returnItemId: uuid('return_item_id')
      .notNull()
      .references(() => returnItems.id, { onDelete: 'cascade' }),

    // The replacement variant the customer wants. No product-only
    // (variant-less) option — every sellable line elsewhere in this
    // schema (order_items, cart_items) resolves to a variant, so an
    // exchange follows the same shape rather than introducing a new one.
    variantId: uuid('variant_id').notNull(),

    quantity: integer('quantity').notNull(),

    // Null until processReturn actually creates the replacement order —
    // the exchange_item itself is written first (recording intent),
    // then this is set once ManualOrdersService.createManualOrder
    // returns the new order's id. No FK: same circular-import reasoning
    // as orders.originatingReturnId (orders.schema.ts would need to
    // import this file, which already imports orders.schema.ts via
    // return-items.schema.ts's own chain back to returns.schema.ts).
    exchangeOrderId: uuid('exchange_order_id'),

    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('exchange_items_return_item_idx').on(t.returnItemId),
    index('exchange_items_exchange_order_idx').on(t.exchangeOrderId),
  ],
);
