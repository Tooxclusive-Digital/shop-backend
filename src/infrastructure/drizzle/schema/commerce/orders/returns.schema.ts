import {
  index,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { companies } from '../../companies/companies.schema';
import { stores } from '../stores/stores.schema';
import { orders } from './orders.schema';

/**
 * Phase 2 of the returns/exchanges plan (docs/pos-gaps/refund-plan.md).
 * Modelled after Shopify's `Return` object, adapted to this schema — see
 * "What Shopify has that we don't" in the plan for the full reasoning.
 *
 * Two-step, deliberately: a return is first logged ('requested') — the
 * customer/cashier says these items are coming back — then separately
 * processed ('closed') once someone has actually inspected them and
 * decided what happens to each line (return_items.disposition). A
 * merchant often knows a return is happening before the item is back in
 * hand, so collapsing these into one step would be wrong even for a
 * first version, not just a nice-to-have.
 */
export const returns = pgTable(
  'returns',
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

    status: text('status')
      .notNull()
      .default('requested')
      .$type<'requested' | 'open' | 'closed' | 'declined' | 'cancelled'>(),

    // Staff-logged only for v1 — no customer-initiated (storefront
    // self-serve) returns yet, so this is never null in practice, but
    // left nullable to match the rest of this schema's actor-column
    // convention (e.g. orderEvents.actorUserId).
    requestedByUserId: uuid('requested_by_user_id'),

    // Top-level reason — optional because a return with more than one
    // line can instead give each return_item its own reason, which
    // takes precedence when present.
    reason: text('reason'),
    note: text('note'),

    processedByUserId: uuid('processed_by_user_id'),
    processedAt: timestamp('processed_at', { withTimezone: true }),

    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('returns_company_order_idx').on(t.companyId, t.orderId),
    index('returns_company_status_idx').on(t.companyId, t.status),
    index('returns_company_created_idx').on(t.companyId, t.createdAt),
  ],
);
