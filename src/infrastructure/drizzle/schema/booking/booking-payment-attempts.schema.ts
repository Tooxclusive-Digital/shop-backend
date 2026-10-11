import {
  numeric,
  pgTable,
  uuid,
  varchar,
  text,
  bigint,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { companies } from '../companies/companies.schema';
import { stores } from '../commerce/stores/stores.schema';
import { orders } from '../commerce/orders/orders.schema';
import { appointments } from './appointments.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';

/**
 * One row per online payment started for a booking (the booking themes
 * take payment to book). The appointment is held as 'pending' while the
 * guest pays; one of these, once paid, records the order and payment and
 * confirms it. The guest's browser, the gateway webhook and the reconcile
 * sweep all confirm through it, as checkout_payment_attempts do for card
 * checkout.
 *
 * kind: 'deposit' (the service's deposit %) or 'full' (no deposit set).
 *
 * status:
 * - open: started, not known to be paid
 * - paid: confirmed the booking (orderId)
 * - needs_review: paid, but the booking couldn't be confirmed (the hold
 *   lapsed and the slot was taken, or it was cancelled); the merchant
 *   rebooks or refunds
 * - failed: the gateway reported the payment failed
 */
export const bookingPaymentAttempts = pgTable(
  'booking_payment_attempts',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    appointmentId: uuid('appointment_id')
      .notNull()
      .references(() => appointments.id, { onDelete: 'cascade' }),

    provider: varchar('provider', { length: 16 }).notNull(),
    reference: varchar('reference', { length: 64 }).notNull(),
    accessCode: text('access_code'),

    kind: varchar('kind', { length: 16 }).notNull().$type<'deposit' | 'full'>(),

    /** What the guest is charged, in `currency`. */
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    currency: varchar('currency', { length: 8 }).notNull(),
    /**
     * Set when the guest pays in another currency than the store's (a
     * Stripe payment to SalesCenta): the amount in the store's currency
     * and the rate, locked when the payment started. Null when equal.
     */
    storeAmountMinor: bigint('store_amount_minor', { mode: 'number' }),
    storeCurrency: varchar('store_currency', { length: 8 }),
    fxRate: numeric('fx_rate', { precision: 24, scale: 12 }),

    status: varchar('status', { length: 16 })
      .notNull()
      .default('open')
      .$type<'open' | 'paid' | 'needs_review' | 'failed'>(),

    orderId: uuid('order_id').references(() => orders.id, {
      onDelete: 'set null',
    }),

    paidAt: timestamp('paid_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('booking_payment_attempts_provider_ref_uq').on(
      t.provider,
      t.reference,
    ),
    index('booking_payment_attempts_appointment_idx').on(t.appointmentId),
    // The reconcile sweep: open attempts by age.
    index('booking_payment_attempts_status_created_idx').on(
      t.status,
      t.createdAt,
    ),
  ],
);
