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
import { defaultId } from 'src/infrastructure/drizzle/id';

/**
 * A company's own colour palette.
 *
 * Colour used to exist only as a string on an option value, which left
 * the storefront guessing a hex from the name (client's
 * product-colors.ts, a 161-line map ending in a grey fallback). That map
 * still exists as the fallback for unconfigured colours — this table is
 * where a merchant's real answer lives.
 *
 * Company-scoped rather than per-product on purpose. product_option_values
 * is unique per option, so it only stops duplicates *within one product*:
 * nothing prevented product A having Red #C0392B and product B Red
 * #E74C3C. The company is the boundary where dedup actually means
 * something.
 */
export const productColors = pgTable(
  'product_colors',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    // e.g. "Bordeaux". What the customer reads in the cart, the order
    // confirmation and the invoice — so it carries meaning on its own,
    // independent of whatever the swatch renders as.
    name: varchar('name', { length: 255 }).notNull(),

    // "#5C011A" — always populated, even once imageUrl lands, so there
    // is something to paint when an image 404s or hasn't loaded.
    hex: varchar('hex', { length: 7 }).notNull(),

    // Phase 2: patterns and textures (marble, oak, florals) that no hex
    // can represent. Nullable and unused for now; the column is carried
    // so adding image swatches later needs no migration here.
    imageUrl: text('image_url'),

    position: integer('position').notNull().default(1),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { mode: 'date' }),
  },
  (table) => [
    // The constraint doing the real work: "Red", "red" and "RED" are one
    // row, so a second red is impossible rather than merely discouraged.
    // Partial on deleted_at so a soft-deleted colour's name frees up.
    uniqueIndex('product_colors_company_name_uq')
      .on(table.companyId, sql`lower(${table.name})`)
      .where(sql`${table.deletedAt} IS NULL`),

    index('product_colors_company_idx').on(table.companyId),
  ],
);
