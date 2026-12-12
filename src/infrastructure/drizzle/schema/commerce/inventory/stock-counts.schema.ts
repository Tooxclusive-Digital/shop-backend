import {
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../../companies/companies.schema';
import { users } from '../../iam/users.schema';
import { productVariants } from '../../catalogs/variants.schema';
import { stores } from '../stores/stores.schema';
import { inventoryLocations } from './inventory-locations.schema';

export type StockCountStatus = 'open' | 'completed' | 'cancelled';

/**
 * A stock count at one location: what was on the shelves, item by item.
 * Open while it's being counted (saved as it goes), then completed, which
 * sets each counted item's stock to what was counted, or cancelled.
 * Items left uncounted keep their stock.
 */
export const stockCounts = pgTable(
  'stock_counts',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    locationId: uuid('location_id')
      .notNull()
      .references(() => inventoryLocations.id, { onDelete: 'cascade' }),

    // SC-0001, per company.
    reference: varchar('reference', { length: 32 }).notNull(),
    status: varchar('status', { length: 16 })
      .notNull()
      .default('open')
      .$type<StockCountStatus>(),
    note: text('note'),

    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    completedBy: uuid('completed_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    completedAt: timestamp('completed_at', { withTimezone: true }),

    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('stock_counts_company_reference_uq').on(
      t.companyId,
      t.reference,
    ),
    index('stock_counts_company_status_idx').on(t.companyId, t.status),
    index('stock_counts_location_idx').on(t.locationId),
  ],
);

/**
 * One item counted. `counted` is saved while the count is open; `expected`
 * (stock on hand just before the count was applied) and the cost are
 * filled in when it's completed, for the variance report.
 */
export const stockCountLines = pgTable(
  'stock_count_lines',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    countId: uuid('count_id')
      .notNull()
      .references(() => stockCounts.id, { onDelete: 'cascade' }),
    productVariantId: uuid('product_variant_id')
      .notNull()
      .references(() => productVariants.id, { onDelete: 'cascade' }),

    counted: integer('counted').notNull(),
    expected: integer('expected'),
    // The variant's cost price when the count was applied.
    unitCost: numeric('unit_cost', { precision: 10, scale: 2 }),

    countedBy: uuid('counted_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('stock_count_lines_count_variant_uq').on(
      t.countId,
      t.productVariantId,
    ),
  ],
);
