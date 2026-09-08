// src/infrastructure/drizzle/schema/expenses/expenses.schema.ts
import {
  pgTable,
  uuid,
  text,
  date,
  numeric,
  boolean,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../companies/companies.schema';
import { stores } from '../commerce/stores/stores.schema';

/**
 * What a merchant spends money on: Rent, Transport, Data.
 *
 * A table rather than an enum, and deliberately not seeded — a salon and
 * a wholesaler share almost no categories, so any default set would be
 * wrong for half of them. Merchants name their own.
 */
export const expenseCategories = pgTable(
  'expense_categories',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    name: text('name').notNull(),

    // Soft delete, like taxes: an expense keeps its category forever, so
    // removing one outright would orphan history a merchant may still be
    // reporting on.
    isActive: boolean('is_active').notNull().default(true),

    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('expense_categories_company_idx').on(t.companyId),
    // Case-insensitive: "Transport" and "transport" are one category, or
    // a report groups the same spending under two headings.
    uniqueIndex('expense_categories_company_name_uq').on(
      t.companyId,
      sql`lower(${t.name})`,
    ),
  ],
);

/**
 * Who the merchant paid.
 *
 * Name only. A supplier here is a label to group spending by — not a
 * contact record with addresses, payment terms and tax rates. Those earn
 * their place when a merchant needs to actually send something to one.
 */
export const suppliers = pgTable(
  'suppliers',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    name: text('name').notNull(),
    isActive: boolean('is_active').notNull().default(true),

    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('suppliers_company_idx').on(t.companyId),
    uniqueIndex('suppliers_company_name_uq').on(
      t.companyId,
      sql`lower(${t.name})`,
    ),
  ],
);

/**
 * Money going out.
 *
 * Deliberately not double-entry: no expense account, no "paid through",
 * no tax split. A merchant asked for somewhere to record what they
 * spent, not a chart of accounts — and every field here has to earn the
 * seconds it costs, since the alternative it competes with is a
 * notebook.
 */
export const expenses = pgTable(
  'expenses',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),

    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    // Nullable, matching taxes: a company-wide expense (an accountant's
    // fee, say) belongs to no single store.
    storeId: uuid('store_id').references(() => stores.id, {
      onDelete: 'set null',
    }),

    // A date, not a timestamp: a merchant records the day they spent it,
    // and the hour is noise that would only complicate period filters.
    spentAt: date('spent_at').notNull(),

    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    currency: text('currency').notNull().default('NGN'),

    // The span this payment covers, when it is not the day it was made.
    //
    // Nigerian shop rent is typically a year or two upfront: ₦2.4M leaves
    // the account once, but the benefit is consumed monthly. Recorded as
    // a single expense, that put the whole amount in one month's P&L —
    // one catastrophic month followed by eleven flattering ones.
    //
    // Both null means a one-off, which is every expense written before
    // this and most written after. Profit & Loss spreads an expense
    // across the days it covers; the expenses list and the category
    // report keep showing the full amount on the day it was paid,
    // because that is what actually left the bank.
    coversFrom: date('covers_from'),
    coversTo: date('covers_to'),

    // Restricted rather than cascaded: deleting a category should not
    // silently delete the spending recorded against it. The soft delete
    // above is the intended path.
    categoryId: uuid('category_id')
      .notNull()
      .references(() => expenseCategories.id, { onDelete: 'restrict' }),

    supplierId: uuid('supplier_id').references(() => suppliers.id, {
      onDelete: 'set null',
    }),

    note: text('note'),

    // The S3 key, not a URL. Product images are public because customers
    // load them; a receipt is a private financial record and is served
    // through a short-lived signed URL instead.
    receiptKey: text('receipt_key'),

    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('expenses_company_idx').on(t.companyId),
    // The shape every list and report query uses: a company's spending
    // over a period, newest first.
    index('expenses_company_spent_at_idx').on(t.companyId, t.spentAt),
    index('expenses_company_category_idx').on(t.companyId, t.categoryId),
    index('expenses_company_supplier_idx').on(t.companyId, t.supplierId),
  ],
);
