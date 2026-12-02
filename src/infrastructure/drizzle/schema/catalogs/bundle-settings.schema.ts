import { pgTable, uuid, numeric, timestamp, text } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { products } from './products.schema';

// One row per bundle product, holding the discount lever that drives the
// bundle's dynamic price (sum of the customer's chosen component variant
// prices, minus this percentage) — separate from `products.regularPrice`/
// `salePrice`, which don't apply to a mix-and-match bundle.
export const bundleSettings = pgTable('bundle_settings', {
  bundleProductId: uuid('bundle_product_id')
    .primaryKey()
    .references(() => products.id, { onDelete: 'cascade' }),

  discountPercent: numeric('discount_percent', { precision: 5, scale: 2 })
    .notNull()
    .default('0'),

  // 'discount': the picks' prices less discountPercent. 'fixed': one price
  // for the set (fixedPrice) whatever is picked.
  priceMode: text('price_mode')
    .$type<'discount' | 'fixed'>()
    .notNull()
    .default('discount'),
  fixedPrice: numeric('fixed_price', { precision: 12, scale: 2 }),

  // Option names (normalised, e.g. "size") every item shares: the shopper
  // picks them once for the whole bundle, so a Queen sheet can't go out
  // with a King duvet.
  sharedOptions: text('shared_options')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),

  createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow(),
});
