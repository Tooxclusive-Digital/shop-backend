import {
  pgTable,
  uuid,
  text,
  numeric,
  boolean,
  integer,
  jsonb,
  timestamp,
  index,
} from 'drizzle-orm/pg-core';
import { companies } from '../companies/companies.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { stores } from '../commerce/stores/stores.schema';
import { shippingRateCalcEnum } from './shipping.enums';

export const shippingOptions = pgTable(
  'shipping_options',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    name: text('name').notNull(), // e.g. "Lagos Island", "Nationwide"

    // ISO 3166-1 alpha-2 (e.g. "NG", "GH"); null = catch-all (applies to any
    // country the store sells to).
    countryCode: text('country_code'),

    // string[] of state/region names for countryCode; empty = catch-all
    // (applies to any state within countryCode, or globally if countryCode
    // is also null).
    states: jsonb('states').$type<string[]>().notNull().default([]),

    // The flat fee when pricingMode is 'flat' (the only mode that existed
    // before weight tiers were added, and still the default for every
    // existing row). Ignored when pricingMode is 'weight' — the price then
    // comes from whichever row in shippingOptionWeightTiers matches the
    // cart's total weight.
    price: numeric('price', { precision: 10, scale: 2 }).notNull().default('0'),

    // 'flat'   — price above, unchanged from the original behaviour.
    // 'weight' — price comes from shippingOptionWeightTiers instead; price
    //            is kept as-is (not cleared) so switching back to 'flat'
    //            doesn't lose the merchant's last flat price.
    // Reuses shippingRateCalcEnum rather than defining a new enum with the
    // same two values, since it already exists for the dormant
    // shipping_rates table and means the same thing here.
    pricingMode: shippingRateCalcEnum('pricing_mode').notNull().default('flat'),

    // Null = no free-shipping rule. Set = shipping is free on this option
    // once the order subtotal is at or above this amount, regardless of
    // pricingMode — checked after the flat/weight price is resolved, not
    // instead of it.
    freeShippingThreshold: numeric('free_shipping_threshold', {
      precision: 12,
      scale: 2,
    }),

    isActive: boolean('is_active').notNull().default(true),

    sortOrder: integer('sort_order').notNull().default(0),

    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('shipping_options_company_idx').on(t.companyId),
    index('shipping_options_company_store_idx').on(t.companyId, t.storeId),
    index('shipping_options_company_active_idx').on(t.companyId, t.isActive),
  ],
);

/**
 * Weight bands for a shipping option in 'weight' pricing mode — the
 * merchant-facing version of the same idea as the dormant
 * shipping_rate_tiers table, but scoped directly to one shipping_options
 * row instead of the zone/rate/carrier chain, and deliberately simpler:
 * no subtotal tiers, no priority tie-breaking. One option, a short list
 * of "up to N kg -> price" rows, the last of which can be open-ended.
 */
export const shippingOptionWeightTiers = pgTable(
  'shipping_option_weight_tiers',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    shippingOptionId: uuid('shipping_option_id')
      .notNull()
      .references(() => shippingOptions.id, { onDelete: 'cascade' }),

    // Inclusive lower bound in grams. The first tier is normally 0.
    minWeightGrams: integer('min_weight_grams').notNull().default(0),

    // Inclusive upper bound in grams. Null means "no upper bound" — the
    // merchant's catch-all top tier ("anything heavier"), which the
    // dormant shipping_rate_tiers table has no equivalent for (it
    // requires both bounds to be set, so it can't express an open-ended
    // top band).
    maxWeightGrams: integer('max_weight_grams'),

    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),

    // Display/evaluation order — bands are meant to be read and matched
    // top to bottom as the merchant arranged them.
    sortOrder: integer('sort_order').notNull().default(0),

    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('shipping_option_weight_tiers_company_idx').on(t.companyId),
    index('shipping_option_weight_tiers_option_idx').on(t.shippingOptionId),
    index('shipping_option_weight_tiers_option_sort_idx').on(
      t.shippingOptionId,
      t.sortOrder,
    ),
  ],
);
