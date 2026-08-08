import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  timestamp,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../companies/companies.schema';
import { stores } from '../commerce/stores/stores.schema';

// Kept separate from product `categories` — services aren't products,
// and this avoids product-specific columns/constraints leaking into a
// different domain.
export const serviceCategories = pgTable(
  'service_categories',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    name: text('name').notNull(),
    slug: text('slug').notNull(),
    description: text('description'),

    sortOrder: integer('sort_order').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { mode: 'date' }),
  },
  (t) => [
    // Partial index — see uq_services_store_slug for why this needs the
    // WHERE clause (soft-deleted rows shouldn't block slug re-use).
    uniqueIndex('uq_service_categories_store_slug')
      .on(t.storeId, t.slug)
      .where(sql`${t.deletedAt} IS NULL`),
    index('idx_service_categories_store').on(t.storeId),
  ],
);
