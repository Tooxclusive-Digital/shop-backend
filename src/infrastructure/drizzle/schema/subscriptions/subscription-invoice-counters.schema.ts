import { integer, pgTable, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';

/**
 * The running sequence for subscription invoice numbers.
 *
 * A single row per year, not per company: these are invoices we issue on
 * our own behalf, so the sequence is ours and must be continuous across
 * every customer. Per-company numbering would let two invoices share a
 * number, and a gap in our books would be invisible.
 *
 * Incremented with UPDATE ... RETURNING inside the issuing transaction,
 * which is atomic — two crons running at once cannot take the same
 * number, where a read-then-write would.
 */
export const subscriptionInvoiceCounters = pgTable(
  'subscription_invoice_counters',
  {
    id: uuid('id').primaryKey().$defaultFn(defaultId),
    /** Calendar year the sequence belongs to; resets each January. */
    year: integer('year').notNull(),
    /** The number the next invoice will take. */
    nextNumber: integer('next_number').notNull().default(1),
  },
  (t) => [uniqueIndex('subscription_invoice_counters_year_idx').on(t.year)],
);
