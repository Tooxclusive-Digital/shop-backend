import {
  pgTable,
  uuid,
  text,
  timestamp,
  index,
  integer,
  jsonb,
  uniqueIndex,
  varchar,
  boolean,
  numeric,
} from 'drizzle-orm/pg-core';
import { companies } from '../../companies/companies.schema';
import { stores } from '../stores/stores.schema'; // adjust path/name to your stores table
import { defaultId } from 'src/infrastructure/drizzle/id';
import { products } from '../../catalogs/products.schema';
import { productVariants } from '../../catalogs/variants.schema';
import { customers } from '../../customers/customers.schema';
import { taxes } from '../../billing/tax/taxes.schema';
import { deals } from '../../pipeline/pipeline.schema';
import { inventoryLocations } from '../inventory/inventory-locations.schema';

export const quoteRequests = pgTable(
  'quote_requests',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),
    quoteNumber: varchar('quote_number', { length: 32 }),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    status: text('status').notNull().default('new'),

    // Optional link to a real customer record — independent of the
    // free-text fields below, which stay authoritative for the quote
    // PDF/notification regardless of whether a customer is linked.
    // Quotes are often a first touchpoint before any customer record
    // exists, so this is deliberately optional, not a replacement.
    customerId: uuid('customer_id').references(() => customers.id, {
      onDelete: 'set null',
    }),

    // Customer input. The email is optional: a customer doesn't need one
    // (a walk-in, a WhatsApp or phone customer), so a quote staff make can
    // go without. A storefront request still asks for it, since that's
    // the only way back to the shopper.
    customerEmail: text('customer_email'),
    customerNote: text('customer_note'),
    customerName: text('customer_name'),

    // Business terms shown on the quote PDF (e.g. deposit/payment schedule)
    // — distinct from customerNote, which is the customer's own message.
    paymentTerms: text('payment_terms'),

    // Optional metadata (utm, referrer, device, etc.)
    meta: jsonb('meta').$type<Record<string, unknown>>(),

    // TTL / lifecycle
    expiresAt: timestamp('expires_at', { mode: 'date' }),
    archivedAt: timestamp('archived_at', { mode: 'date' }),

    // Optional links to downstream objects
    convertedInvoiceId: uuid('converted_invoice_id'),
    convertedOrderId: uuid('converted_order_id'),

    // Where the quote was made: the location its creator was working at.
    // Null for storefront requests and quotes from before this column;
    // a converted quote also counts as its order's location. Lists filter
    // on it (the location dropdown on Quotes).
    locationId: uuid('location_id').references(() => inventoryLocations.id, {
      onDelete: 'set null',
    }),

    // The Follow-ups deal this quote was made for. A deal can have several;
    // its current one is the latest not archived. Sending, converting and
    // paying move the deal along (DealTriggers).
    dealId: uuid('deal_id').references(() => deals.id, {
      onDelete: 'set null',
    }),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { mode: 'date' }),

    // Quote lifecycle
    createdZohoAt: timestamp('created_zoho_at', { mode: 'date' }),
    sentAt: timestamp('sent_at', { mode: 'date' }),
    acceptedAt: timestamp('accepted_at', { mode: 'date' }),
    convertedAt: timestamp('converted_at', { mode: 'date' }),

    // Money
    currency: text('currency').default('GBP'),

    // Deprecated — never populated. Superseded by the typed totals columns
    // below (mirrors invoices.schema.ts's subtotalMinor/discountMinor/
    // shippingMinor/taxMinor/adjustmentMinor pattern). Left in place rather
    // than dropped since removing a column needs its own migration pass.
    totalsSnapshot: jsonb('totals_snapshot').$type<{
      subtotal?: number;
      tax?: number;
      shipping?: number;
      discount?: number;
      total?: number;
    }>(),

    // -----------------------------
    // Header-level totals (minor units) — Zoho-style quote pricing.
    // All NOT NULL DEFAULT 0 so existing quote rows backfill safely.
    // -----------------------------
    subtotalMinor: integer('subtotal_minor').notNull().default(0),

    // Flat discount OR percentage — like invoices, only one is meaningful
    // at a time; percent is applied against subtotalMinor when set.
    discountMinor: integer('discount_minor').notNull().default(0),
    discountPercent: numeric('discount_percent', {
      precision: 5,
      scale: 2,
    })
      .notNull()
      .default('0'),

    shippingMinor: integer('shipping_minor').notNull().default(0),
    taxMinor: integer('tax_minor').notNull().default(0),
    adjustmentMinor: integer('adjustment_minor').notNull().default(0),
    totalMinor: integer('total_minor').notNull().default(0),

    // Tax-inclusive vs tax-exclusive pricing mode for the whole quote —
    // mirrors the "Tax Inclusive" dropdown in the Zoho quote form.
    taxInclusive: boolean('tax_inclusive').notNull().default(false),

    // Zoho estimate ownership on quote (all nullable)
    zohoContactId: text('zoho_contact_id'),
    zohoOrganizationId: text('zoho_organization_id'),
    zohoEstimateId: text('zoho_estimate_id'),
    zohoEstimateNumber: text('zoho_estimate_number'),
    zohoEstimateStatus: text('zoho_estimate_status'),

    // Sync health
    lastSyncedAt: timestamp('last_synced_at', { mode: 'date' }),
    syncError: text('sync_error'),
  },
  (table) => [
    index('idx_quote_requests_company_store').on(
      table.companyId,
      table.storeId,
    ),
    index('idx_quote_requests_store_status').on(table.storeId, table.status),
    index('idx_quote_requests_store_created').on(
      table.storeId,
      table.createdAt,
    ),
    index('idx_quote_requests_expires').on(table.expiresAt),
    index('idx_quote_requests_zoho_estimate_id').on(table.zohoEstimateId),
    index('idx_quote_requests_deal').on(table.dealId),
    // Same store-scoped numbering gap as orders' order_number_unique —
    // quote_series is scoped by companyId+storeId (per the "Move
    // order/quote numbering to per-store series" migration), so two
    // stores in the same company can both legitimately produce
    // QT-000001. storeId included here is the fix; generate and run the
    // migration for this before relying on it.
    uniqueIndex('quote_requests_company_quote_number_unique').on(
      table.companyId,
      table.storeId,
      table.quoteNumber,
    ),
  ],
);

export const quoteRequestItems = pgTable(
  'quote_request_items',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    quoteRequestId: uuid('quote_request_id')
      .notNull()
      .references(() => quoteRequests.id, { onDelete: 'cascade' }),

    // Optional product references (can be null for custom lines)
    productId: uuid('product_id').references(() => products.id, {
      onDelete: 'set null',
    }),
    variantId: uuid('variant_id').references(() => productVariants.id, {
      onDelete: 'set null',
    }),

    // Snapshot fields so quote remains readable even if product changes later
    nameSnapshot: text('name_snapshot').notNull(),
    variantSnapshot: text('variant_snapshot'), // e.g. "Size: Twin · Color: Blue"

    // Any selected attributes (Size/Color/etc.)
    attributes: jsonb('attributes').$type<Record<string, string | null>>(),
    imageUrl: text('image_url'), // optional snapshot for UI
    quantity: integer('quantity').notNull().default(1),
    position: integer('position').notNull().default(1),

    // ✅ Admin pricing (minor units, e.g. pennies)
    unitPriceMinor: integer('unit_price_minor'), // null until quoted
    discountMinor: integer('discount_minor').default(0), // optional
    lineNote: text('line_note'),

    // -----------------------------
    // Per-line tax (mirrors invoice_lines.schema.ts) — nullable/defaulted
    // so existing items backfill safely.
    // -----------------------------
    taxId: uuid('tax_id').references(() => taxes.id, { onDelete: 'set null' }),
    taxName: text('tax_name'),
    taxRateBps: integer('tax_rate_bps').notNull().default(0),
    taxInclusive: boolean('tax_inclusive').notNull().default(false),
    taxExempt: boolean('tax_exempt').notNull().default(false),
    taxMinor: integer('tax_minor').notNull().default(0),

    // Derived, stored line totals (minor units) — kept stable once quoted,
    // same rationale as invoice_lines.lineNetMinor/lineTotalMinor.
    lineNetMinor: integer('line_net_minor').notNull().default(0),
    lineTotalMinor: integer('line_total_minor').notNull().default(0),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { mode: 'date' }),
  },
  (table) => [
    index('idx_quote_request_items_quote_position').on(
      table.quoteRequestId,
      table.position,
    ),
    index('idx_quote_request_items_product').on(table.productId),
    index('idx_quote_request_items_variant').on(table.variantId),

    // Prevent duplicates of the same product+variant within a quote request
    uniqueIndex('uq_quote_request_items_unique_line').on(
      table.quoteRequestId,
      table.productId,
      table.variantId,
      table.nameSnapshot,
    ),
  ],
);

// Deprecated — superseded by quoteSeries below (store-scoped). Kept only
// so existing rows aren't dropped; no code writes to this table anymore.
export const quoteCounters = pgTable(
  'quote_counters',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),
    companyId: uuid('company_id').notNull(),
    nextNumber: integer('next_number').notNull().default(1),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
  },
  (t) => [uniqueIndex('quote_counters_company_unique').on(t.companyId)],
);

// Per-store quote numbering, mirroring invoice_series/order_series — each
// store gets its own independent QT-000001, 000002, ... sequence instead
// of sharing one company-wide counter.
export const quoteSeries = pgTable(
  'quote_series',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    name: text('name').notNull().default('Default'),
    prefix: text('prefix').notNull().default('QT-'),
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
    uniqueIndex('quote_series_company_store_name_unique').on(
      t.companyId,
      t.storeId,
      t.name,
    ),
  ],
);
