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
import { defaultId } from 'src/infrastructure/drizzle/id';

// One row per component PRODUCT inside a premium bundle. Unlike the legacy
// `bundle_items` table (which pins one fixed variant per slot), a component
// here is a whole product — the customer picks its variant on the storefront
// (same picker mechanism as any variable product), matching the Boll &
// Branch-style mix-and-match bundle experience.
export const bundleComponents = pgTable(
  'bundle_components',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    bundleProductId: uuid('bundle_product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),

    // Restrict (not cascade): a product in active use as a bundle component
    // can't be deleted out from under it — remove it from the bundle first.
    componentProductId: uuid('component_product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),

    quantity: integer('quantity').notNull().default(1),

    // The variants a shopper may pick for this item. Null offers every
    // active variant (variants added later included); a list offers only
    // those, like Shopify's per-component variant selection.
    allowedVariantIds: uuid('allowed_variant_ids').array(),

    sortOrder: integer('sort_order').notNull().default(0),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('bundle_components_bundle_component_unique').on(
      t.bundleProductId,
      t.componentProductId,
    ),
    index('idx_bundle_components_company_id').on(t.companyId),
    index('idx_bundle_components_bundle_product_id').on(t.bundleProductId),
    index('idx_bundle_components_component_product_id').on(
      t.componentProductId,
    ),
  ],
);
