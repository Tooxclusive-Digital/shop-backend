import {
  pgTable,
  uuid,
  varchar,
  boolean,
  timestamp,
  index,
  uniqueIndex,
  text,
  bigint,
} from 'drizzle-orm/pg-core';
import { companies } from '../companies/companies.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { customerTypeEnum } from '../enum.schema';

export const customers = pgTable(
  'customers',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    storeId: uuid('store_id'),

    /**
     * Canonical name used for invoices & UI.
     * Example: "John Doe" or "Acme Ltd"
     */
    displayName: varchar('display_name', { length: 255 }).notNull(),

    type: customerTypeEnum('type').notNull().default('individual'),

    // Optional structured fields (handy for UI/search)
    firstName: varchar('first_name', { length: 100 }),
    lastName: varchar('last_name', { length: 100 }),
    companyName: varchar('company_name', { length: 255 }),

    /**
     * Primary billing contact info (NOT authentication)
     */
    billingEmail: varchar('billing_email', { length: 255 }),
    phone: varchar('phone', { length: 50 }),

    /**
     * Tax identity (optional)
     */
    taxId: varchar('tax_id', { length: 100 }), // VAT/TIN/etc

    marketingOptIn: boolean('marketing_opt_in').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),

    /**
     * Set when Resend reports a hard/soft bounce for this address.
     * Excluded from all future campaign sends regardless of marketingOptIn.
     */
    emailBounced: boolean('email_bounced').notNull().default(false),
    emailBouncedAt: timestamp('email_bounced_at', { withTimezone: true }),

    /**
     * Set when the customer clicks the marketing opt-in confirmation link.
     * Only rows imported/created without prior consent (e.g. bulk import)
     * go through this flow — see MarketingOptInService.
     */
    marketingOptInConfirmedAt: timestamp('marketing_opt_in_confirmed_at', {
      withTimezone: true,
    }),

    notes: text('notes'),

    /**
     * Store credit the customer holds, cached from store_credit_entries
     * (the sum of their rows) and updated in the same transaction as each
     * entry. In the store's default currency.
     */
    storeCreditMinor: bigint('store_credit_minor', { mode: 'number' })
      .notNull()
      .default(0),

    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('customers_company_idx').on(t.companyId),
    index('customers_company_active_idx').on(t.companyId, t.isActive),
    index('customers_company_display_name_idx').on(t.companyId, t.displayName),

    // new-customer reporting cards filter by createdAt within a company —
    // without this it's a full-table scan that grows with the requested
    // date range
    index('customers_company_created_idx').on(t.companyId, t.createdAt),

    /**
     * Uniqueness for billing email, scoped per store rather than per
     * company — a customer is a per-store record; the same person
     * emailing/booking at two different stores under one company gets
     * two separate customer rows, one per store (see
     * AdminCustomersService.findOrCreateByEmail, and the hard
     * "customer does not belong to this store" check in
     * orders.service.ts, which this now genuinely matches).
     *
     * Enforce via SQL partial unique index:
     *
     * CREATE UNIQUE INDEX uq_customers_company_store_billing_email_not_null
     * ON customers(company_id, store_id, billing_email)
     * WHERE billing_email IS NOT NULL;
     */
    uniqueIndex('uq_customers_company_store_billing_email').on(
      t.companyId,
      t.storeId,
      t.billingEmail,
    ),
  ],
);
