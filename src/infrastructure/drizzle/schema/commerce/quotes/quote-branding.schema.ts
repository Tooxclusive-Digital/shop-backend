// Quote-specific branding — deliberately separate from invoiceBranding so
// invoice PDFs are unaffected by quote-only fields (hero banner, alt
// payment method). Falls back to invoiceBranding's logo/bank details for
// anything not set here (see quote-pdf.service.ts).
import {
  pgTable,
  uuid,
  text,
  timestamp,
  jsonb,
  index,
} from 'drizzle-orm/pg-core';
import { companies } from '../../companies/companies.schema';
import { defaultId } from 'src/infrastructure/drizzle/id';

export const quoteBranding = pgTable(
  'quote_branding',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    // null = default for company; non-null = store-specific
    storeId: uuid('store_id'),

    // Wide hero banner shown at the top of the quote PDF instead of a
    // small corner logo. Falls back to invoiceBranding.logoUrl if unset.
    bannerUrl: text('banner_url'),

    // Optional secondary payment method (e.g. PayPal, international
    // transfer instructions) shown alongside the bank details block.
    altPaymentMethod: jsonb('alt_payment_method').$type<{
      label?: string;
      value?: string;
    }>(),

    // Footer note shown at the bottom of the quote PDF (e.g. tax/terms
    // disclaimer). Falls back to invoiceBranding.footerNote if unset, so
    // existing companies keep their current quote footer until they set
    // one explicitly — see quote-pdf.service.ts.
    footerNote: text('footer_note'),

    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index('quote_branding_company_store_idx').on(t.companyId, t.storeId)],
);
