import {
  pgTable,
  uuid,
  text,
  boolean,
  timestamp,
  uniqueIndex,
  index,
  varchar,
} from 'drizzle-orm/pg-core';
import { companies } from '../../companies/companies.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';

export const stores = pgTable(
  'stores',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    name: text('name').notNull(),
    slug: text('slug').notNull(), // used in /storefront/:slug/...
    imageUrl: text('image_url'),
    imageAltText: text('image_alt_text'),
    storeEmail: text('store_email'),

    defaultCurrency: text('default_currency').notNull().default('USD'),
    defaultLocale: text('default_locale').notNull().default('en'),
    supportedCurrencies: text('supported_currencies').array(),

    isActive: boolean('is_active').notNull().default(true),

    /**
     * This store takes bookings: Bookings in its admin sidebar, booking
     * themes, and online booking on its storefront. Per store, so a
     * company with a shop and a salon gets bookings on the salon only.
     * company_subscriptions.bookings_enabled is kept in step as "any
     * store takes bookings" for what still reads it company-wide.
     */
    bookingsEnabled: boolean('bookings_enabled').notNull().default(false),

    /**
     * Enterprise accounts send paid orders through dispatch (an inventory
     * manager confirms before stock leaves). On, staff at this store may
     * also fulfil an order straight away when its origin location has
     * the stock, as other plans do; dispatch stays available beside it.
     * Ignored for other plans, which always fulfil directly.
     */
    directFulfilmentEnabled: boolean('direct_fulfilment_enabled')
      .notNull()
      .default(false),

    /**
     * How a rider confirms a delivery (docs/deliveries/plan.md): 'tap'
     * (Delivered is one tap, a photo optional), 'photo' (a photo is
     * needed) or 'code' (the 4-digit code sent to the customer). Tap by
     * default: most customers won't see an emailed code.
     */
    deliveryProof: varchar('delivery_proof', { length: 16 })
      .notNull()
      .default('tap')
      .$type<'tap' | 'photo' | 'code'>(),

    /**
     * When the merchant took the online shop offline; null while it is open.
     * Shoppers see "We'll be back soon" and can't order or book. The till,
     * the admin, payment links, invoices and tracking carry on.
     */
    storefrontPausedAt: timestamp('storefront_paused_at', { mode: 'date' }),

    /**
     * One of our demo shops, which fills up from its theme's sample shop
     * (storefront_themes.sample_store_id) for everyone and never sells.
     */
    showsSamples: boolean('shows_samples').notNull().default(false),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { mode: 'date' }),
  },
  (table) => [
    // Each company can reuse slugs that other companies use, but not within itself.
    uniqueIndex('stores_company_slug_unique').on(table.companyId, table.slug),
    index('idx_stores_company_id').on(table.companyId),
    index('idx_stores_is_active').on(table.isActive),
  ],
);
