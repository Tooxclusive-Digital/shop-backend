import {
  index,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { companies } from '../../companies/companies.schema';
import { stores } from '../stores/stores.schema';
import { productVariants } from '../../catalogs/variants.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';

/**
 * The same product in two stores of one company: variants are per store
 * and SKUs unique company-wide, so a store-to-store transfer has to know
 * which variant a line becomes at the destination. Saved the first time
 * (picked by someone, or created by a transfer) so later transfers match
 * it on their own, either way round (docs/transfers/plan.md, phase 3).
 */
export const variantLinks = pgTable(
  'variant_links',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    fromVariantId: uuid('from_variant_id')
      .notNull()
      .references(() => productVariants.id, { onDelete: 'cascade' }),

    toVariantId: uuid('to_variant_id')
      .notNull()
      .references(() => productVariants.id, { onDelete: 'cascade' }),

    // toVariantId's store: one match per variant per destination store.
    toStoreId: uuid('to_store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('variant_links_from_store_uq').on(t.fromVariantId, t.toStoreId),
    index('variant_links_to_variant_idx').on(t.toVariantId),
    index('variant_links_company_idx').on(t.companyId),
  ],
);
