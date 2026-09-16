import {
  pgTable,
  uuid,
  timestamp,
  integer,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { companies } from '../companies/companies.schema';
import { products } from './products.schema';
import { productImages } from './images.schema';
import { productOptionValues } from './options.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';

/**
 * Which of a product's photos belong to which option value — the five
 * Navy shots, the five Clay shots.
 *
 * A join table rather than a column on product_images, because the
 * ordering is per value: Navy's hero is not Clay's hero, and one
 * `position` column shared across the gallery cannot express both. It
 * also lets one image belong to several values, which is how a size
 * chart or a fabric-detail shot stays visible whichever colour is
 * selected, without a special case for "shared" images.
 *
 * Keyed to option VALUES, not colours. A merchant whose visual axis is
 * "Material: Linen / Cotton" gets the same behaviour with no extra work,
 * and nothing here knows or cares that the common case is colour.
 *
 * Entirely additive: a product with no rows here renders exactly as it
 * did before, so this ships without a backfill and without touching the
 * existing galleries. variants.imageId is untouched too — it still
 * drives the swatch thumbnail and the product card; this adds a gallery
 * dimension beside it rather than replacing it.
 */
export const productOptionValueImages = pgTable(
  'product_option_value_images',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    // Denormalised from the image so the storefront can load a whole
    // product's mapping in one indexed read, without joining back
    // through product_images to filter by product.
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),

    optionValueId: uuid('option_value_id')
      .notNull()
      .references(() => productOptionValues.id, { onDelete: 'cascade' }),

    imageId: uuid('image_id')
      .notNull()
      .references(() => productImages.id, { onDelete: 'cascade' }),

    // Order within THIS value's gallery. Position 1 is that colour's
    // hero, and is what the swatch thumbnail falls back to.
    position: integer('position').notNull().default(1),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { mode: 'date' }),
  },
  (table) => [
    // One row per image per value — tagging the same photo to Navy twice
    // is a mistake, not a way to show it twice.
    uniqueIndex('product_option_value_images_value_image_uq')
      .on(table.optionValueId, table.imageId)
      .where(sql`${table.deletedAt} IS NULL`),

    // The storefront read: every tagged image for a product, in order.
    index('product_option_value_images_product_value_position_idx').on(
      table.productId,
      table.optionValueId,
      table.position,
    ),

    index('product_option_value_images_company_idx').on(table.companyId),
  ],
);
