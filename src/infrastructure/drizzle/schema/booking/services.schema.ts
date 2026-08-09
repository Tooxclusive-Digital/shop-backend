import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  timestamp,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../companies/companies.schema';
import { stores } from '../commerce/stores/stores.schema';
import { media } from '../content/media/media.schema';
import { serviceCategories } from './service-categories.schema';
import { servicePricingTypeEnum } from './booking.enums';

// The real, bookable services catalog — replaces the previously static
// "pricingCards" JSON config on the storefront.
export const services = pgTable(
  'services',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    categoryId: uuid('category_id').references(() => serviceCategories.id, {
      onDelete: 'set null',
    }),

    name: text('name').notNull(), // "Bridal Trial"
    slug: text('slug').notNull(),
    description: text('description'),

    // Storefront card content — rich text (from the admin's Tiptap editor)
    // rendered as-is on the service card, e.g. "<ul><li>60 min
    // consultation</li></ul>" or plain <p> copy. Replaces an earlier
    // plain string[] "features" column.
    featuresHtml: text('features_html'),

    pricingType: servicePricingTypeEnum('pricing_type')
      .notNull()
      .default('flat'),
    priceMinor: integer('price_minor'), // smallest currency unit; null for 'custom'
    // Column kept in DB for now (production data, migration deferred) but
    // unused by application code — currency is always derived live from
    // the owning store's defaultCurrency instead. Do not read/write this.
    currency: text('currency').notNull().default('GBP'),
    priceSuffix: text('price_suffix'), // "/Onwards", "/person" — display only

    // Merchant-configurable deposit, per service. Null/0 = no deposit
    // required (pay in full, or pay in person — see isBookableOnline).
    depositPercent: integer('deposit_percent'),

    durationMinutes: integer('duration_minutes').notNull(), // drives slot generation
    bufferBeforeMinutes: integer('buffer_before_minutes').notNull().default(0),
    bufferAfterMinutes: integer('buffer_after_minutes').notNull().default(0),

    // How far out a customer may book, and minimum notice required.
    minLeadTimeHours: integer('min_lead_time_hours').notNull().default(24),
    maxAdvanceDays: integer('max_advance_days').notNull().default(180),

    maxPartySize: integer('max_party_size').notNull().default(1), // >1 for group bookings

    imageId: uuid('image_id').references(() => media.id, {
      onDelete: 'set null',
    }),

    sortOrder: integer('sort_order').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    isBookableOnline: boolean('is_bookable_online').notNull().default(true), // false = "Enquire Now" only, no live calendar

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { mode: 'date' }),
  },
  (t) => [
    // Partial index — only active (non-soft-deleted) rows need a unique
    // slug. Without the WHERE clause, re-using a slug after deleting the
    // original service would fail with a duplicate-key error even though
    // the app-level check (which does filter by deletedAt) says it's fine.
    uniqueIndex('uq_services_store_slug')
      .on(t.storeId, t.slug)
      .where(sql`${t.deletedAt} IS NULL`),
    index('idx_services_store').on(t.storeId),
    index('idx_services_category').on(t.categoryId),
    index('idx_services_active').on(t.isActive),
  ],
);
