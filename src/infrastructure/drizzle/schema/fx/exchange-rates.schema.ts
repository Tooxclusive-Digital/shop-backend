import {
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  varchar,
} from 'drizzle-orm/pg-core';

/**
 * The latest exchange rate per currency pair, refreshed once a day.
 *
 * Used only to SHOW prices in a shopper's currency ("≈ £24"). Nothing is
 * charged, stored or reported in these: carts, orders and payments stay
 * in the store's own currency.
 *
 * One row per pair, overwritten on each refresh — there is no history.
 * Rates are stored against a single base (USD, whatever the provider
 * quotes in) and crossed on read, so 160 rows cover every pair.
 */
export const exchangeRates = pgTable(
  'exchange_rates',
  {
    base: varchar('base', { length: 3 }).notNull(),
    quote: varchar('quote', { length: 3 }).notNull(),
    /** How many units of `quote` one unit of `base` buys. */
    rate: numeric('rate', { precision: 24, scale: 12 }).notNull(),
    /** Who supplied it, e.g. "exchangerate-api". */
    source: text('source').notNull(),
    /** When the provider says the rate was last updated. */
    publishedAt: timestamp('published_at', { withTimezone: true }),
    fetchedAt: timestamp('fetched_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.base, t.quote] })],
);
