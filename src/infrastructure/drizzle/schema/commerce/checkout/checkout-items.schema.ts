import {
  pgTable,
  uuid,
  integer,
  numeric,
  varchar,
  text,
  jsonb,
  timestamp,
  index,
} from 'drizzle-orm/pg-core';
import { companies } from '../../companies/companies.schema';
import { checkouts } from './checkouts.schema';
import { products } from '../../catalogs/products.schema';
import { productVariants } from '../../catalogs/variants.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';

export const checkoutItems = pgTable(
  'checkout_items',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    checkoutId: uuid('checkout_id')
      .notNull()
      .references(() => checkouts.id, { onDelete: 'cascade' }),

    productId: uuid('product_id').references(() => products.id, {
      onDelete: 'set null',
    }),
    variantId: uuid('variant_id').references(() => productVariants.id, {
      onDelete: 'set null',
    }),

    // Discriminator for non-product line items (currently: booked
    // services). Explicit rather than inferred from serviceId presence so
    // existing product-only code paths can assert itemType === 'product'
    // and fail loudly instead of silently mistreating a service row.
    // No FK on serviceId/appointmentId — soft references, matching the
    // existing productId/variantId pattern, and avoids a cross-domain FK
    // from commerce into booking.
    itemType: varchar('item_type', { length: 16 }).notNull().default('product'),
    serviceId: uuid('service_id'),
    appointmentId: uuid('appointment_id'),

    sku: varchar('sku', { length: 64 }),
    name: text('name').notNull(),
    quantity: integer('quantity').notNull(),

    unitPrice: numeric('unit_price', { precision: 12, scale: 2 }).notNull(),
    lineTotal: numeric('line_total', { precision: 12, scale: 2 }).notNull(),

    attributes: jsonb('attributes').$type<Record<string, any>>(),
    metadata: jsonb('metadata').$type<Record<string, any>>(),

    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('checkout_items_company_checkout_idx').on(t.companyId, t.checkoutId),
  ],
);
