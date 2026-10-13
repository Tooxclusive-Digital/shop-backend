import {
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { companies } from '../companies/companies.schema';

/**
 * A recurring charge billed alongside a company's subscription, for a
 * fixed term.
 *
 * Negotiated arrangements — a project repaid in instalments, a bespoke
 * service — are not plan changes: repricing the plan would reprice it for
 * every other customer on it, and putting the combined figure on the
 * subscription would report project income as subscription revenue.
 *
 * Held as data rather than a special case in billing code so the term
 * ends on its own. A hardcoded company id has to be remembered and
 * removed by a person, and the invoice keeps going out if they forget;
 * `endsAt` needs nobody.
 */
export const subscriptionAddons = pgTable(
  'subscription_addons',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),

    /** Printed verbatim as the invoice line. */
    description: text('description').notNull(),
    amountNGN: integer('amount_ngn').notNull(),

    /** Inclusive first and last billing periods. */
    startsAt: date('starts_at').notNull(),
    endsAt: date('ends_at').notNull(),

    /** Why this exists, for whoever finds it later. */
    note: text('note'),

    /**
     * The plugin this add-on unlocks while it is active (a PluginKey, e.g.
     * 'follow_ups'). Null for an add-on that is only a charge.
     */
    grantsPlugin: varchar('grants_plugin', { length: 40 }),

    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('subscription_addons_company_idx').on(t.companyId),
    index('subscription_addons_company_plugin_idx').on(
      t.companyId,
      t.grantsPlugin,
    ),
  ],
);
