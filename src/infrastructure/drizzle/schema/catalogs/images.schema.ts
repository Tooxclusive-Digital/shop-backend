import {
  pgTable,
  uuid,
  text,
  timestamp,
  integer,
  index,
  uniqueIndex,
  check,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { companies } from '../companies/companies.schema';
import { products } from './products.schema';
import { productVariants } from './variants.schema';
import { productOptionValues } from './options.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';

export const productImages = pgTable(
  'product_images',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),

    variantId: uuid('variant_id').references(() => productVariants.id, {
      onDelete: 'set null',
    }),

    // Attaches this image to an option VALUE (e.g. "White") rather than a
    // specific variant row — every variant that includes this option
    // value inherits it (see productVariantOptionValues), unless that
    // variant has its own direct variantId-pinned image, which wins.
    // Mutually exclusive with variantId (see the check constraint below).
    optionValueId: uuid('option_value_id').references(
      () => productOptionValues.id,
      { onDelete: 'set null' },
    ),

    // ✅ filename as sent from frontend (optional)
    fileName: text('file_name'),

    // ✅ NEW: metadata
    mimeType: text('mime_type'),
    size: integer('size'), // bytes
    width: integer('width'), // px
    height: integer('height'), // px

    url: text('url').notNull(),

    // ✅ accessibility
    altText: text('alt_text'),
    storageKey: text('storage_key'),
    position: integer('position').notNull().default(1),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),

    deletedAt: timestamp('deleted_at', { mode: 'date' }),
  },
  (table) => [
    index('idx_product_images_product_position').on(
      table.productId,
      table.position,
    ),
    uniqueIndex('uq_product_images_variant').on(
      table.companyId,
      table.productId,
      table.variantId,
    ),
    // One image per option value (e.g. one "White" photo), same
    // one-per-target rule the variant image already follows.
    uniqueIndex('uq_product_images_option_value').on(
      table.companyId,
      table.productId,
      table.optionValueId,
    ),
    // variantId and optionValueId are two different attachment targets —
    // an image is either pinned to one exact variant OR shared across
    // every variant with a given option value, never both at once.
    check(
      'chk_product_images_variant_xor_option_value',
      sql`NOT (${table.variantId} IS NOT NULL AND ${table.optionValueId} IS NOT NULL)`,
    ),
  ],
);
