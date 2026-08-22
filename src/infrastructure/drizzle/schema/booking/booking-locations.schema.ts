import {
  boolean,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../companies/companies.schema';
import { stores } from '../commerce/stores/stores.schema';

/**
 * Where a booking takes place.
 *
 * Its own table rather than a column on stores or a reuse of
 * inventory_locations: a service business has studios and salons, not
 * warehouses, and a merchant may work from more than one address. The
 * inventory table also has no street line, only city and postcode, so it
 * could not hold an address specific enough to put on a calendar invite.
 *
 * This is the merchant's own premises. When the merchant travels, the
 * client supplies the address at booking time and it lives on the
 * appointment instead — see appointments.metadata.location.
 */
export const bookingLocations = pgTable(
  'booking_locations',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    /** What the merchant calls it — "Croydon Studio". */
    name: text('name').notNull(),

    /**
     * Street line, kept separate from the locality parts so the address
     * can be composed in the order a calendar or map expects.
     */
    addressLine: text('address_line'),
    city: text('city'),
    region: text('region'),
    postalCode: text('postal_code'),
    /** ISO 3166-1 alpha-2, e.g. GB. */
    country: text('country'),

    /** Anything a client needs on arrival — "ring the top bell". */
    directions: text('directions'),

    /** Used when a booking does not name one. */
    isDefault: boolean('is_default').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),

    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    index('booking_locations_store_idx').on(t.storeId),
    index('booking_locations_company_idx').on(t.companyId),
  ],
);
