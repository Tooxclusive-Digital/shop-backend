import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  timestamp,
  index,
  AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { addonResponseTypeEnum } from './booking.enums';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../companies/companies.schema';
import { stores } from '../commerce/stores/stores.schema';

// Store-wide optional charges a guest can add to any booking — e.g. a
// home-service fee, early/late appointment surcharge, transportation flat
// rate. Deliberately NOT linked to specific services (v1): these are
// generic charges that apply regardless of which service is booked,
// unlike services.depositPercent which is per-service pricing.
//
// No online payment is collected for these (bookings are WhatsApp-only,
// see booking-checkout.service.ts) — selecting one just adds it to the
// guest's WhatsApp message so the merchant can confirm/charge manually.
export const serviceAddons = pgTable(
  'service_addons',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    name: text('name').notNull(), // "Home service charge"
    description: text('description'),

    priceMinor: integer('price_minor').notNull(),
    // Column kept in DB for now (production data, migration deferred) but
    // unused by application code — currency is always derived live from
    // the owning store's defaultCurrency instead. Do not read/write this.
    currency: text('currency').notNull().default('GBP'),

    sortOrder: integer('sort_order').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),

    // When true, the guest must type a short response when selecting this
    // addon (e.g. an address for a travel/home-service fee). Generic — not
    // tied to any specific addon or service. See appointments.metadata.addonResponses.
    requiresText: boolean('requires_text').notNull().default(false),
    textLabel: text('text_label'), // e.g. "What's your address?"

    /**
     * What the answer is, so the booking flow and the calendar can act on
     * it rather than treating every response as opaque text. 'address'
     * additionally marks the booking as taking place at the client's
     * place, not the merchant's.
     */
    responseType: addonResponseTypeEnum('response_type')
      .notNull()
      .default('text'),

    // When set, the guest can only select this addon if the referenced
    // addon is also selected — e.g. "Croydon Transportation" only makes
    // sense alongside "Home service charge". Self-referencing FK within
    // the same store; enforced both in the storefront UI (dependent addons
    // stay hidden until the required one is checked) and server-side in
    // BookingCheckoutService.start.
    requiresAddonId: uuid('requires_addon_id').references(
      (): AnyPgColumn => serviceAddons.id,
      { onDelete: 'set null' },
    ),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { mode: 'date' }),
  },
  (t) => [
    index('idx_service_addons_store').on(t.storeId),
    index('idx_service_addons_active').on(t.isActive),
  ],
);
