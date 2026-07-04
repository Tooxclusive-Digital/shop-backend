import {
  pgTable,
  uuid,
  integer,
  timestamp,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';
import { companies } from '../companies/companies.schema';
import { products } from './products.schema';
import { productVariants } from './variants.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';

// One row per component variant inside a bundle product.
// The bundle itself is a `products` row with product_type = 'bundle'.
export const bundleItems = pgTable(
  'bundle_items',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    bundleProductId: uuid('bundle_product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),

    // Restrict (not cascade): a variant in active use by a bundle can't be
    // deleted out from under it — remove it from the bundle first.
    componentVariantId: uuid('component_variant_id')
      .notNull()
      .references(() => productVariants.id, { onDelete: 'restrict' }),

    quantity: integer('quantity').notNull().default(1),
    sortOrder: integer('sort_order').notNull().default(0),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('bundle_items_bundle_component_unique').on(
      t.bundleProductId,
      t.componentVariantId,
    ),
    index('idx_bundle_items_company_id').on(t.companyId),
    index('idx_bundle_items_bundle_product_id').on(t.bundleProductId),
    index('idx_bundle_items_component_variant_id').on(t.componentVariantId),
  ],
);
