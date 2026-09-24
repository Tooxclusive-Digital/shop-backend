import {
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
  bigint,
  index,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { orders } from './orders.schema';
import { companies } from '../../companies/companies.schema';

export const orderItems = pgTable(
  'order_items',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'restrict' }),

    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),

    productId: uuid('product_id'),
    variantId: uuid('variant_id'),

    // Discriminator for non-product line items (currently: booked
    // services) — see checkout_items.itemType for the full rationale.
    // No FK on serviceId/appointmentId, matching productId/variantId's
    // existing soft-reference shape on this table.
    itemType: varchar('item_type', { length: 16 }).notNull().default('product'),
    serviceId: uuid('service_id'),
    appointmentId: uuid('appointment_id'),

    sku: varchar('sku', { length: 64 }),
    name: text('name').notNull(),

    quantity: integer('quantity').notNull(),

    // Existing (major)
    unitPrice: numeric('unit_price', { precision: 12, scale: 2 }).notNull(),
    lineTotal: numeric('line_total', { precision: 12, scale: 2 }).notNull(),

    // The variant's cost at the moment of sale, snapshotted like
    // unitPrice beside it — never looked up live.
    //
    // Restocking at a new price would otherwise rewrite the profit on
    // every past order: last quarter's P&L would change every time the
    // merchant buys stock, with nothing to explain why.
    //
    // Nullable, and null means "unknown", not zero. Every order placed
    // before this column existed has none, so margin reporting must
    // exclude those lines rather than claim they cost nothing.
    unitCost: numeric('unit_cost', { precision: 12, scale: 2 }),

    // ✅ NEW (minor)
    unitPriceMinor: bigint('unit_price_minor', { mode: 'number' })
      .notNull()
      .default(0),
    lineTotalMinor: bigint('line_total_minor', { mode: 'number' })
      .notNull()
      .default(0),

    // How much of this line has already been refunded — checked before
    // accepting a further refund on the same line (see RefundsService),
    // and read here rather than summed from refund_items on every request.
    refundedQuantity: integer('refunded_quantity').notNull().default(0),
    refundedAmountMinor: bigint('refunded_amount_minor', { mode: 'number' })
      .notNull()
      .default(0),

    // How much of this line has been claimed by a Return (returns.schema),
    // regardless of how each return resolves — distinct from
    // refundedQuantity because a returned unit can be declined
    // (resolution: 'none') or, from Phase 3, exchanged instead of
    // refunded. Checked in ReturnsService.requestReturn so the same
    // units can't be claimed by two overlapping return requests.
    returnedQuantity: integer('returned_quantity').notNull().default(0),

    attributes: jsonb('attributes'),

    // ✅ NEW: carries structured line-item context that doesn't fit
    // `attributes` (e.g. a bundle row's `bundleSelections` — the customer's
    // chosen component variants) through from checkout_items/cart_items,
    // which already have this column.
    metadata: jsonb('metadata'),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  },
  (t) => [
    index('order_items_company_order_idx').on(t.companyId, t.orderId),
    index('order_items_company_product_idx').on(t.companyId, t.productId),
    index('order_items_company_variant_idx').on(t.companyId, t.variantId),
    // Single-lookup path for "which order is this appointment's" —
    // avoids joining through order_items with no index otherwise.
    index('order_items_company_appointment_idx').on(
      t.companyId,
      t.appointmentId,
    ),
  ],
);
