import {
  pgTable,
  uuid,
  text,
  integer,
  timestamp,
  jsonb,
  boolean,
  index,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../companies/companies.schema';
import { stores } from '../commerce/stores/stores.schema';
import { customers } from '../customers/customers.schema';
import { services } from './services.schema';
import { bookingLocations } from './booking-locations.schema';
import { bookingResources } from './booking-resources.schema';
import { paymentStatusEnum } from '../enum.schema';
import { appointmentStatusEnum, appointmentSourceEnum } from './booking.enums';

export const appointments = pgTable(
  'appointments',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),

    serviceId: uuid('service_id')
      .notNull()
      .references(() => services.id, { onDelete: 'restrict' }),
    /**
     * Which of the merchant's premises this booking is at. Null when the
     * merchant travels — the client's address is on metadata.location
     * instead — or when the merchant has set no locations at all.
     */
    locationId: uuid('location_id').references(() => bookingLocations.id, {
      onDelete: 'set null',
    }),

    resourceId: uuid('resource_id')
      .notNull()
      .references(() => bookingResources.id, { onDelete: 'restrict' }),

    // Nullable: guest booking is allowed — no account required.
    // customerId links it to a real customer record when one exists.
    customerId: uuid('customer_id').references(() => customers.id, {
      onDelete: 'set null',
    }),

    // Snapshotted at booking time so the appointment record stays
    // accurate even if the customer edits their profile later, and so
    // guest bookings (no customerId) still have contact details.
    guestName: text('guest_name').notNull(),
    guestEmail: text('guest_email').notNull(),
    guestPhone: text('guest_phone'),

    startAt: timestamp('start_at', {
      mode: 'date',
      withTimezone: true,
    }).notNull(),
    endAt: timestamp('end_at', { mode: 'date', withTimezone: true }).notNull(),

    partySize: integer('party_size').notNull().default(1),

    // Snapshot of service pricing at booking time — protects historical
    // records from later price changes on the service itself.
    priceMinor: integer('price_minor'),
    currency: text('currency').notNull().default('GBP'),

    // Deposit tracking — depositPercent/depositMinor are snapshotted from
    // services.depositPercent at booking time (0/null = no deposit
    // required). paymentStatus reuses the platform's existing payment
    // status enum rather than inventing a parallel one.
    //
    // paymentStatus is a CACHED ROLLUP, not the source of truth once
    // orderId is set — the real ledger is the `payments` rows linked to
    // that order. It's written by AppointmentOrdersService/AppointmentsService
    // whenever a linked payment lands, purely so list/badge views can
    // render without joining into orders/payments. An appointment with no
    // orderId yet (deposit never recorded) has nothing to derive from, so
    // it stays 'pending' until the first payment is recorded.
    depositPercent: integer('deposit_percent'),
    depositMinor: integer('deposit_minor'),
    paymentStatus: paymentStatusEnum('payment_status')
      .notNull()
      .default('pending'),

    // Bookings auto-confirm once a slot passes availability checks, unless
    // a payment hold or the store's merchant-approval opt-in (see
    // requiresApproval below) applies — those insert as 'pending' instead.
    status: appointmentStatusEnum('status').notNull().default('pending'),
    source: appointmentSourceEnum('source').notNull().default('storefront'),

    customerNote: text('customer_note'), // "Wedding is outdoors, please bring..."
    internalNote: text('internal_note'), // staff-only

    cancelledAt: timestamp('cancelled_at', { mode: 'date' }),
    cancellationReason: text('cancellation_reason'),

    // Booking-checkout linkage. Soft references (no FK) — keeps commerce
    // as the only side with a hard dependency direction; booking doesn't
    // import commerce schema files. orderId is set once checkout
    // completes; checkoutId is set as soon as a checkout session starts
    // for this appointment, so an abandoned checkout can be traced back
    // to the hold it created. holdExpiresAt drives the sweep that
    // releases an abandoned 'pending' hold back to availability — see
    // the no_overlapping_appointments EXCLUDE constraint (migration
    // 0089), which already covers status IN ('pending','confirmed') and
    // is reused as-is as the hold's double-booking guard.
    checkoutId: uuid('checkout_id'),
    orderId: uuid('order_id'),
    holdExpiresAt: timestamp('hold_expires_at', {
      mode: 'date',
      withTimezone: true,
    }),

    // True when this 'pending' row is a merchant-approval request (see
    // booking.require_merchant_approval company setting), not a
    // payment-pending hold — both share status='pending' and
    // holdExpiresAt (same sweeper, same overlap guard), so this is what
    // tells them apart: the sweeper's cancellationReason and the guest
    // email differ depending on which one timed out, and the admin UI
    // needs to know whether to show Confirm/Decline or nothing at all.
    requiresApproval: boolean('requires_approval').notNull().default(false),

    // Free-form extension point (form field answers beyond the fixed
    // columns above, UTM/referrer tracking, etc.) without a migration.
    metadata: jsonb('metadata').notNull().default({}),

    // Google Calendar sync (one-way push: this appointment -> the
    // store's connected Google Calendar, via GoogleCalendarSyncService).
    // Mirrors how Zoho tracks its own external ids directly on source
    // rows rather than in metadata — explicit columns are easier to
    // query/index than jsonb for something every appointment can have.
    googleEventId: text('google_event_id'),
    googleSyncedAt: timestamp('google_synced_at', { mode: 'date' }),
    googleSyncError: text('google_sync_error'),

    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_appointments_store').on(t.storeId),
    index('idx_appointments_resource_start').on(t.resourceId, t.startAt),
    index('idx_appointments_customer').on(t.customerId),
    index('idx_appointments_status').on(t.status),
    // Fast lookup for the availability query; the actual overlap GUARD is
    // a hand-added EXCLUDE constraint in the generated migration (Drizzle
    // can't express EXCLUDE USING gist natively) — see the migration
    // file for the "no_overlapping_appointments" constraint.
    index('idx_appointments_start_end').on(t.startAt, t.endAt),
    // Sweeper query: pending holds whose expiry has passed.
    index('idx_appointments_hold_expires').on(t.holdExpiresAt),
    // "Which appointment does this order belong to" — set the first time
    // a merchant records the deposit (see AppointmentOrdersService).
    index('idx_appointments_order').on(t.orderId),
  ],
);
