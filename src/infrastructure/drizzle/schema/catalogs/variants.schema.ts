import {
  pgTable,
  uuid,
  text,
  boolean,
  timestamp,
  varchar,
  numeric,
  jsonb,
  uniqueIndex,
  index,
  integer,
} from 'drizzle-orm/pg-core';
import { companies } from '../companies/companies.schema';
import { products } from './products.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { productImages } from './images.schema';
import { stores } from '../commerce/stores/stores.schema';

export const productVariants = pgTable(
  'product_variants',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),
    varId: integer('var_id').generatedAlwaysAsIdentity(),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),

    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    imageId: uuid('image_id').references(() => productImages.id, {
      onDelete: 'set null',
    }),

    // SKU is unique per company (nullable allowed)
    sku: varchar('sku', { length: 64 }),
    barcode: varchar('barcode', { length: 64 }),
    barcodeImageUrl: text('barcode_image_url'),
    // Human-friendly variant title, e.g. "Red / M"
    title: text('title'),

    // Denormalised option values (linked to product_options by position)
    option1: varchar('option1', { length: 255 }),
    option2: varchar('option2', { length: 255 }),
    option3: varchar('option3', { length: 255 }),

    isActive: boolean('is_active').notNull().default(true),

    // --- Pricing ---
    // Base / regular price of this variant
    regularPrice: numeric('regular_price', {
      precision: 10,
      scale: 2,
    }).notNull(),

    // What this variant costs the merchant, for margin and COGS.
    //
    // Nullable: existing products have no cost and nobody should be made
    // to backfill before the rest of the catalogue works. A report must
    // therefore exclude lines without a cost rather than treat null as
    // zero, which would report 100% margin.
    //
    // One field, not a valuation model. FIFO, average cost and layered
    // restocks are what turn this into an accounting system; the price
    // paid most recently is enough to answer "what is my margin".
    costPrice: numeric('cost_price', { precision: 10, scale: 2 }),

    // Optional sale/discounted price
    salePrice: numeric('sale_price', { precision: 10, scale: 2 }),
    saleStartAt: timestamp('sale_start_at', { mode: 'date' }),
    saleEndAt: timestamp('sale_end_at', { mode: 'date' }),

    // Currency for this price (base currency of catalog/company)
    currency: varchar('currency', { length: 10 }).notNull().default('NGN'),

    // Weight is always kg (shipping weight bands price on it). Length,
    // width and height are in dimensionUnit, which the merchant picks per
    // variant (src/domains/catalog/dimension-units.ts); sizes typed before
    // there was a choice were cm.
    weight: numeric('weight', { precision: 10, scale: 3 }),
    length: numeric('length', { precision: 10, scale: 2 }),
    width: numeric('width', { precision: 10, scale: 2 }),
    height: numeric('height', { precision: 10, scale: 2 }),
    dimensionUnit: varchar('dimension_unit', { length: 8 })
      .$type<'cm' | 'm' | 'in' | 'ft'>()
      .notNull()
      .default('cm'),

    metadata: jsonb('metadata').notNull().default({}),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { mode: 'date' }),
  },
  (table) => [
    index('idx_variants_company_id').on(table.companyId),
    index('idx_variants_store_id').on(table.storeId),
    index('idx_variants_product_id').on(table.productId),
    uniqueIndex('variants_company_sku_unique').on(table.companyId, table.sku),
  ],
);
