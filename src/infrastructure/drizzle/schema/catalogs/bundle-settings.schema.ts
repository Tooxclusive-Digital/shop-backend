import { pgTable, uuid, numeric, timestamp } from 'drizzle-orm/pg-core';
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

  createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow(),
});
