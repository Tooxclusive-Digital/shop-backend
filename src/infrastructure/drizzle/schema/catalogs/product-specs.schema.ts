import {
  pgTable,
  uuid,
  text,
  varchar,
  timestamp,
  integer,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { companies } from '../companies/companies.schema';
import { products } from './products.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';

/**
 * A product's specifications, as rows rather than prose.
 *
 * Product content already exists as free text — `why_you_will_love_it`
 * and friends, plus a Details blob — which reads fine on one page but
 * cannot be compared across products. "Preferred by those with chronic
 * backaches" is positioning; "firmness 6" is a fact two products can be
 * lined up on.
 *
 * Deliberately generic: nothing here knows what a mattress is. A duvet
 * gets tog and fill power, a speaker gets battery life and output, a
 * bedsheet gets nothing and its page looks exactly as it does today.
 * The storefront decides what to render from which groups are present,
 * so adding specs is the only action needed to enrich a page.
 *
 * Company-scoped with the store inherited through the product, matching
 * product_options and product_images — a product belongs to exactly one
 * store, so a denormalised store_id here could only ever disagree with
 * it.
 */
export const productSpecs = pgTable(
  'product_specs',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),

    /**
     * Which block this row belongs to on the storefront — "dimensions",
     * "layers", "performance". Null means ungrouped, rendered in a
     * generic table.
     *
     * The group is what drives layout: a "dimensions" group becomes a
     * size table, "layers" an ordered list. No template field or
     * category matching involved.
     */
    group: varchar('group', { length: 100 }),

    /**
     * Stable machine name — "width", "firmness", "layer_1". Derived
     * from the label in the admin for now.
     *
     * This is what a future comparison page joins on, so two products
     * only line up if they use the same key. Free-text entry makes that
     * easy to get wrong ("firmness" vs "Firmness Level"); a company-level
     * spec catalogue is the fix, deliberately deferred.
     */
    key: varchar('key', { length: 100 }).notNull(),

    /** What the shopper reads: "Width", "Firmness". */
    label: varchar('label', { length: 255 }).notNull(),

    /**
     * Text, not a number, on purpose. Specs are as often "Latex comfort
     * layer" or "Medium-firm" as they are 150, and a numeric column
     * would force the interesting half into a second field.
     */
    value: text('value').notNull(),

    /** "cm", "kg", "nights". Null where the value speaks for itself. */
    unit: varchar('unit', { length: 32 }),

    position: integer('position').notNull().default(1),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { mode: 'date' }),
  },
  (table) => [
    // One row per key per product. Partial on deleted_at so a removed
    // spec frees its key for reuse.
    uniqueIndex('product_specs_product_key_uq')
      .on(table.productId, table.key)
      .where(sql`${table.deletedAt} IS NULL`),

    // The storefront's read: every spec for a product, in group order.
    index('product_specs_product_group_position_idx').on(
      table.productId,
      table.group,
      table.position,
    ),

    index('product_specs_company_idx').on(table.companyId),
  ],
);
