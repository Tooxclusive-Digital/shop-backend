import {
  pgTable,
  uuid,
  integer,
  timestamp,
  index,
  boolean,
} from 'drizzle-orm/pg-core';
import { inventoryTransfers } from './inventory-transfers.schema';
import { productVariants } from '../../catalogs/variants.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';

export const inventoryTransferItems = pgTable(
  'inventory_transfer_items',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    transferId: uuid('transfer_id')
      .notNull()
      .references(() => inventoryTransfers.id, { onDelete: 'cascade' }),

    productVariantId: uuid('product_variant_id')
      .notNull()
      .references(() => productVariants.id, { onDelete: 'cascade' }), // TODO update this back to str 'restrict' later

    // Planned: what the draft (or request) asks for. > 0
    quantity: integer('quantity').notNull(),

    // What the origin dispatched, never above planned.
    quantityDispatched: integer('quantity_dispatched').notNull().default(0),
    // What the destination received into stock, over one or more receipts.
    quantityReceived: integer('quantity_received').notNull().default(0),
    // Arrived damaged: recorded at receipt, not put into stock; part of the
    // shortfall a manager settles.
    quantityDamaged: integer('quantity_damaged').notNull().default(0),
    // The shortfall, as a manager settled it: written off, or put back at
    // the origin. A line is done when received + written off + returned
    // equals dispatched.
    quantityWrittenOff: integer('quantity_written_off').notNull().default(0),
    quantityReturned: integer('quantity_returned').notNull().default(0),

    // Store to store (docs/transfers/plan.md, phase 3): the variant this
    // line becomes at the destination, which belongs to another store.
    // Null on a transfer within one store, and on a cross-store line with
    // no match yet: dispatch creates one then (a Draft copy).
    toVariantId: uuid('to_variant_id').references(() => productVariants.id, {
      onDelete: 'set null',
    }),
    // Dispatch created toVariantId's product in the destination store, so
    // the Receive page can ask someone there to check it and publish it.
    toVariantCreated: boolean('to_variant_created').notNull().default(false),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_inventory_transfer_items_transfer_id').on(table.transferId),
    index('idx_inventory_transfer_items_variant_id').on(table.productVariantId),
  ],
);
