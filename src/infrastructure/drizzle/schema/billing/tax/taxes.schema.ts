// src/modules/billing/tax/schema/taxes.schema.ts
import {
  pgTable,
  uuid,
  text,
  boolean,
  integer,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../../companies/companies.schema';
import { stores } from '../../commerce/stores/stores.schema';
import { isNull, sql } from 'drizzle-orm';

export const taxes = pgTable(
  'taxes',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    // ✅ nullable for company default tax
    storeId: uuid('store_id').references(() => stores.id, {
      onDelete: 'set null',
    }),

    name: text('name').notNull(), // "VAT", "GST"
    code: text('code'), // optional: "VAT_NG"
    rateBps: integer('rate_bps').notNull(), // 750 = 7.5%

    // if true: prices already include tax
    isInclusive: boolean('is_inclusive').notNull().default(false),

    isDefault: boolean('is_default').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),

    // Which automatic channels this tax applies to.
    //
    // Replaces the company-wide checkout.charge_tax setting, which could
    // only say "tax online: yes or no" for whichever tax happened to be
    // the default. These sit on the row, so a merchant can keep one tax
    // for the storefront and another that only gets used elsewhere.
    //
    // Only the two channels that pick a tax *automatically* have a flag.
    // Invoices and quotes take a taxId per line, chosen by the merchant,
    // so there is nothing there for a flag to gate.
    //
    // applyToWebsite is nullable and null reads as off, so an existing
    // row cannot start charging customers more before a merchant has
    // said so. applyToPos defaults to on, matching today, where the till
    // applies the default tax unconditionally.
    applyToWebsite: boolean('apply_to_website'),
    applyToPos: boolean('apply_to_pos').default(true),

    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    // --------------------
    // Indexes
    // --------------------
    index('taxes_company_idx').on(t.companyId),
    index('taxes_company_store_idx').on(t.companyId, t.storeId),
    index('taxes_active_idx').on(t.companyId, t.storeId, t.isActive),

    // --------------------
    // Uniqueness rules
    // --------------------

    // 1️⃣ One tax name per (company + store)
    uniqueIndex('taxes_company_store_name_uq').on(
      t.companyId,
      t.storeId,
      t.name,
    ),

    // 2️⃣ Only ONE company default tax (storeId IS NULL)
    uniqueIndex('taxes_company_default_uq')
      .on(t.companyId)
      .where(isNull(t.storeId)),

    // 3️⃣ At most one ACTIVE tax per store per automatic channel.
    //
    // The storefront and POS both take LIMIT 1, so a second tax flagged
    // for the same channel would be silently ignored — the merchant sets
    // it up, sees no error, and it never applies. Better to refuse the
    // write than to accept a configuration that does nothing.
    //
    // Partial on isActive too: deactivating a tax should free its channel
    // for another one, which is how a merchant swaps rates.
    uniqueIndex('taxes_store_website_uq')
      .on(t.companyId, t.storeId)
      .where(sql`${t.applyToWebsite} = true AND ${t.isActive} = true`),

    uniqueIndex('taxes_store_pos_uq')
      .on(t.companyId, t.storeId)
      .where(sql`${t.applyToPos} = true AND ${t.isActive} = true`),
  ],
);
