import {
  index,
  jsonb,
  numeric,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
  text,
  integer,
  bigint,
  boolean,
} from 'drizzle-orm/pg-core';
import { pickupLocations } from '../checkout/pickup-locations.schema';
import { shippingZones } from '../../shipping/shipping-zones.schema';
import { shippingRates } from '../../shipping/shipping-rates.schema';
import { inventoryLocations } from '../inventory/inventory-locations.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../../companies/companies.schema';
import { stores } from '../stores/stores.schema';
import { checkouts } from '../checkout/checkouts.schema';
import { carts } from '../cart/carts.schema';
import { quoteRequests } from '../quotes/quote-requests.schema';

export const orders = pgTable(
  'orders',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),
    orderNumber: varchar('order_number', { length: 32 }).notNull(),
    // The shopper's tracking number for a delivery order: 8 random
    // characters, stored without the dash (shown 7KQ4-M9XP). Made the first
    // time anything needs it (ensureTrackingCode), never at checkout, so
    // most orders don't have one. Unlike the order number it can't be
    // guessed, so it opens the store's Track page.
    trackingCode: varchar('tracking_code', { length: 16 }),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    checkoutId: uuid('checkout_id').references(() => checkouts.id, {
      onDelete: 'cascade',
    }),

    quoteRequestId: uuid('quote_request_id').references(
      () => quoteRequests.id,
      {
        onDelete: 'set null',
      },
    ),

    cartId: uuid('cart_id').references(() => carts.id, { onDelete: 'cascade' }),

    status: varchar('status', { length: 32 }).notNull(),
    channel: varchar('channel', { length: 16 }).notNull(),
    // Rung up at a till. Set when the order is made with the 'pos' channel
    // and kept if the channel is put right later (a WhatsApp customer sold
    // at the till), so the till's takings still count the sale.
    soldAtTill: boolean('sold_at_till').notNull().default(false),
    currency: varchar('currency', { length: 8 }).notNull(),

    customerId: uuid('customer_id'),

    // Set only on an exchange order created by ReturnsService.processReturn
    // (Phase 3 of docs/pos-gaps/refund-plan.md) — points back at the
    // returns.id that produced it. No FK: returns.schema.ts already
    // imports orders.schema.ts for returns.orderId, so a reverse FK here
    // would be a genuine circular module reference, not just a type-only
    // one. Soft reference instead, matching order_items.serviceId/
    // appointmentId's existing convention on this same schema.
    originatingReturnId: uuid('originating_return_id'),

    // Client-generated (mobile POS offline queue) — a UUID the till
    // creates the moment the cashier taps "Complete sale", stored with
    // the locally-queued sale and sent on every sync attempt. Lets a
    // retried/duplicated sync return the original order instead of
    // creating a second one. Null for every order that isn't from an
    // offline-queued POS checkout — see docs/pos-gaps/offline-mode.md.
    idempotencyKey: uuid('idempotency_key'),

    fulfillmentModel: text('fulfillment_model')
      .notNull()
      .default('stock_first')
      .$type<'stock_first' | 'payment_first'>(),
    // How the goods reach the customer: 'shipping' (delivered to an
    // address), 'pickup' (collected from a pickup location) or 'in_store'
    // (handed over at the sale, as at the POS). Null until someone decides
    // for a manual or WhatsApp order.
    deliveryMethodType: varchar('delivery_method_type', { length: 16 }),

    pickupLocationId: uuid('pickup_location_id').references(
      () => pickupLocations.id,
      { onDelete: 'set null' },
    ),

    shippingZoneId: uuid('shipping_zone_id').references(
      () => shippingZones.id,
      { onDelete: 'set null' },
    ),

    selectedShippingRateId: uuid('selected_shipping_rate_id').references(
      () => shippingRates.id,
      { onDelete: 'set null' },
    ),

    shippingMethodLabel: text('shipping_method_label'),

    shippingAddress: jsonb('shipping_address').$type<Record<string, any>>(),
    billingAddress: jsonb('billing_address').$type<Record<string, any>>(),

    originInventoryLocationId: uuid('origin_inventory_location_id').references(
      () => inventoryLocations.id,
      { onDelete: 'set null' },
    ),
    sourceType: varchar('source_type', { length: 32 }).default('manual'),

    paymentMethodType: varchar('payment_method_type', { length: 32 }),
    paymentProvider: varchar('payment_provider', { length: 32 }),

    shippingQuote: jsonb('shipping_quote').$type<Record<string, any>>(),

    paidAt: timestamp('paid_at', { withTimezone: true }),
    // When the order actually transitioned to status = 'fulfilled' — the
    // correct sales-recognition date for gross-sales analytics. createdAt
    // can lag well behind this (an order built up over several days
    // before dispatch); paidAt is unreliable for lay-buy/pay-later orders,
    // which can be fulfilled long before payment is recorded, or have a
    // late/backfilled payment retroactively stamp today's date. Nullable
    // because existing orders predate this column.
    fulfilledAt: timestamp('fulfilled_at', { withTimezone: true }),

    // 🔗 Zoho linkage
    zohoOrganizationId: text('zoho_organization_id'),
    zohoContactId: text('zoho_contact_id'),
    zohoEstimateId: text('zoho_estimate_id'),
    zohoEstimateNumber: text('zoho_estimate_number'),
    zohoEstimateStatus: text('zoho_estimate_status'),
    zohoSalesOrderId: text('zoho_sales_order_id'),
    zohoInvoiceId: text('zoho_invoice_id'),
    zohoSyncedAt: timestamp('zoho_synced_at'),
    zohoSyncError: text('zoho_sync_error'),

    // -----------------------------
    // Existing (major units) - keep for now
    // -----------------------------
    subtotal: numeric('subtotal', { precision: 12, scale: 2 }).notNull(),
    discountTotal: numeric('discount_total', {
      precision: 12,
      scale: 2,
    }).notNull(),
    taxTotal: numeric('tax_total', { precision: 12, scale: 2 }).notNull(),
    shippingTotal: numeric('shipping_total', {
      precision: 12,
      scale: 2,
    }).notNull(),
    total: numeric('total', { precision: 12, scale: 2 }).notNull(),

    // -----------------------------
    // ✅ NEW: minor units (authoritative for billing/invoicing)
    // -----------------------------
    subtotalMinor: bigint('subtotal_minor', { mode: 'number' })
      .notNull()
      .default(0),
    discountTotalMinor: bigint('discount_total_minor', { mode: 'number' })
      .notNull()
      .default(0),
    taxTotalMinor: bigint('tax_total_minor', { mode: 'number' })
      .notNull()
      .default(0),
    shippingTotalMinor: bigint('shipping_total_minor', { mode: 'number' })
      .notNull()
      .default(0),
    totalMinor: bigint('total_minor', { mode: 'number' }).notNull().default(0),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
  },
  (t) => [
    // Order numbers are allocated per store now (order_series is scoped
    // by companyId+storeId — see the "Move order/quote numbering to
    // per-store series" migration), so two stores in the same company
    // both legitimately produce ORD-000001. This constraint was never
    // updated to match when that migration landed, so it still rejects
    // the second store's first order as a duplicate of the first's.
    // storeId included here is the actual fix — generate and run the
    // migration for this before relying on it.
    uniqueIndex('order_number_unique').on(
      t.companyId,
      t.storeId,
      t.orderNumber,
    ),

    uniqueIndex('orders_company_cart_unique').on(t.companyId, t.cartId),
    uniqueIndex('orders_company_checkout_unique').on(t.companyId, t.checkoutId),

    // Postgres unique indexes allow any number of NULLs, so this only
    // constrains the rows that actually have an idempotencyKey (offline-
    // queued POS sales) — every other order is unaffected.
    uniqueIndex('orders_company_idempotency_key_unique').on(
      t.companyId,
      t.idempotencyKey,
    ),

    index('orders_status_idx').on(t.companyId, t.status),
    index('orders_delivery_idx').on(t.companyId, t.deliveryMethodType),
    index('orders_pickup_idx').on(t.companyId, t.pickupLocationId),

    // ✅ helpful for finance/reporting and billing pipelines
    index('orders_company_created_idx').on(t.companyId, t.createdAt),

    // keyset pagination on the external API: seek by (createdAt, id)
    // within a store (btree scans backwards for the DESC order)
    index('orders_store_created_id_idx').on(
      t.companyId,
      t.storeId,
      t.createdAt,
      t.id,
    ),
    index('orders_company_store_created_idx').on(
      t.companyId,
      t.storeId,
      t.createdAt,
    ),
    index('orders_company_status_created_idx').on(
      t.companyId,
      t.status,
      t.createdAt,
    ),

    // reporting queries filter/sort by paidAt (revenue cards, recent
    // orders, sales timeseries) — without this they fall back to a
    // full company scan that grows with the requested date range
    index('orders_company_paid_idx').on(t.companyId, t.paidAt),
    index('orders_company_store_paid_idx').on(t.companyId, t.storeId, t.paidAt),

    // gross-sales queries filter/sort by fulfilledAt — same rationale as
    // the paidAt indexes above.
    index('orders_company_fulfilled_idx').on(t.companyId, t.fulfilledAt),
    index('orders_company_store_fulfilled_idx').on(
      t.companyId,
      t.storeId,
      t.fulfilledAt,
    ),
    // Across every company: a code opens one order, wherever it's typed.
    uniqueIndex('orders_tracking_code_uq').on(t.trackingCode),
  ],
);

// Deprecated — superseded by orderSeries below (store-scoped). Kept only so
// existing rows aren't dropped; no code writes to this table anymore.
export const orderCounters = pgTable(
  'order_counters',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),
    companyId: uuid('company_id').notNull(),
    nextNumber: integer('next_number').notNull().default(1),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
  },
  (t) => [uniqueIndex('order_counters_company_unique').on(t.companyId)],
);

// Per-store order numbering, mirroring invoice_series — each store gets
// its own independent ORD-000001, 000002, ... sequence instead of sharing
// one company-wide counter (the bug order_counters had).
export const orderSeries = pgTable(
  'order_series',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    name: text('name').notNull().default('Default'), // "Default", "Storefront checkout"
    prefix: text('prefix').notNull().default('ORD-'),
    padding: integer('padding').notNull().default(6),

    nextNumber: integer('next_number').notNull().default(1),

    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('order_series_company_store_name_unique').on(
      t.companyId,
      t.storeId,
      t.name,
    ),
  ],
);
