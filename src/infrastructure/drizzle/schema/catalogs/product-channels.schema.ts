// src/db/schema/catalog/product-channels.schema.ts
import {
  pgTable,
  uuid,
  timestamp,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';
import { companies } from '../companies/companies.schema';
import { products } from './products.schema';
import { salesChannelEnum } from '../enum.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';

// Presence of a row = product is sellable/visible on that channel. A
// product with zero rows here is invisible everywhere (draft/archived
// products, or a product explicitly pulled from every channel).
export const productChannels = pgTable(
  'product_channels',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),

    channel: salesChannelEnum('channel').notNull(),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('product_channels_unique').on(table.productId, table.channel),
    index('product_channels_company_idx').on(table.companyId),
    // Storefront/POS queries filter by (companyId, channel) then join
    // products on productId — this covers that lookup directly.
    index('product_channels_company_channel_idx').on(
      table.companyId,
      table.channel,
    ),
  ],
);
