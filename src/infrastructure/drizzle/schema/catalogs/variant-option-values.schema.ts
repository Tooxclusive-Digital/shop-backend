import {
  pgTable,
  uuid,
  timestamp,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';
import { companies } from '../companies/companies.schema';
import { productVariants } from './variants.schema';
import { productOptionValues } from './options.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';

/**
 * Which product_option_values a variant is made of — e.g. a "Bath / White"
 * variant links to the "Bath" (Size) and "White" (Colour) option-value
 * rows. product_variants.option1/2/3 already denormalise these as plain
 * strings for display, but string equality isn't a safe join key (values
 * aren't guaranteed unique across options, casing/whitespace can drift).
 * This junction is the reliable variant <-> option-value link, and is
 * what lets an image attached to the "White" option value (see
 * product_images.option_value_id) resolve onto every variant that
 * includes White, without re-uploading it per variant.
 *
 * Populated by VariantsService.generateVariantsForProduct at the same
 * time it inserts each variant — it already has the option-value ids in
 * hand from the combination it just generated.
 */
export const productVariantOptionValues = pgTable(
  'product_variant_option_values',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id, { onDelete: 'cascade' }),

    optionValueId: uuid('option_value_id')
      .notNull()
      .references(() => productOptionValues.id, { onDelete: 'cascade' }),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('variant_option_values_variant_option_unique').on(
      table.variantId,
      table.optionValueId,
    ),
    index('idx_variant_option_values_variant').on(table.variantId),
    index('idx_variant_option_values_option_value').on(table.optionValueId),
  ],
);
