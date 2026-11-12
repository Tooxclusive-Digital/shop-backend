import {
  index,
  pgTable,
  text,
  timestamp,
  uuid,
  bigint,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../../companies/companies.schema';
import { stores } from '../stores/stores.schema';
import { orders } from './orders.schema';
import { payments } from '../../billing/payment/payments.schema';
import { inventoryLocations } from '../inventory/inventory-locations.schema';

/**
 * Phase 1 of the returns/exchanges plan (docs/pos-gaps/refund-plan.md) —
 * a flat refund record, no Return object yet (that's Phase 2).
 *
 * Deliberately not a payment-gateway transaction: this platform does not
 * call Paystack's (or any) refund API (decided 2026-09-24, see
 * docs/pos-gaps/refunds.md). A merchant has already refunded the customer
 * themselves, by whatever means — this row is the record of what was
 * refunded and why, plus the trigger for the stock return and order-total
 * correction that need to happen inside our system regardless of how the
 * money moved. There is no status/lifecycle column because recording a
 * refund *is* the completed action — nothing async is started.
 */
export const refunds = pgTable(
  'refunds',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),

    // Which payment this relates to, for reference only — refunding it
    // never updates payments.status (see module comment above).
    paymentId: uuid('payment_id').references(() => payments.id, {
      onDelete: 'set null',
    }),

    initiatedByUserId: uuid('initiated_by_user_id'),

    reason: text('reason').notNull(),
    note: text('note'),

    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),

    // Where the money went: back to the customer ('original', the
    // merchant paid it out themselves) or onto their store credit
    // ('store_credit'), in which case no money left the store.
    destination: text('destination')
      .$type<'original' | 'store_credit'>()
      .notNull()
      .default('original'),

    // Where the returned stock went back to. Nullable — a refund can be
    // issued with nothing physically returned (e.g. a price adjustment,
    // or goods too damaged to restock), in which case no inventory
    // adjustment happens at all.
    restockLocationId: uuid('restock_location_id').references(
      () => inventoryLocations.id,
      { onDelete: 'set null' },
    ),

    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('refunds_company_order_idx').on(t.companyId, t.orderId),
    index('refunds_company_created_idx').on(t.companyId, t.createdAt),
  ],
);
