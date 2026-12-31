import { sql, type SQL } from 'drizzle-orm';
import { SCHEDULED_SEND_FAILED } from 'src/domains/campaigns/inputs/campaigns.type';
import { MOVED_OFF_ORDER } from 'src/domains/customers/store-credit/moved-off-order';

/**
 * The questions SalesCenta asks itself each morning. Each is a plain query
 * for things that should never exist, so an empty answer means it's fine.
 *
 * A check returns one row per thing found:
 *   ref           what it is, the same every day, so a new one can be told
 *                 from yesterday's
 *   company_id    whose it is, or null when it's SalesCenta's own
 *   label         how a person would name it (an order or invoice number)
 *   amount_minor  the money in it, if any
 *   currency
 *   since         roughly when it went wrong
 *
 * Demo and deleted companies are left out by the caller. Keep each check to
 * things that need someone: one that is wrong on an ordinary day teaches
 * people to ignore the page.
 */
export type HealthGroup = 'money' | 'stock' | 'plans' | 'messages' | 'links';

export type HealthCheck = {
  key: string;
  group: HealthGroup;
  /** Reads as the problem: "Paid invoices left as Draft". */
  title: string;
  /** What it means for the merchant or for SalesCenta. */
  means: string;
  /** Where to start. */
  todo: string;
  query: SQL;
};

// Store credit made from money that was on the order.
const movedOff = sql.raw(
  `(${MOVED_OFF_ORDER.map((k) => `'${k}'`).join(', ')})`,
);

// What an order has been paid, and what has gone back or been kept as the
// customer's store credit.
const ORDER_MONEY = sql`
  SELECT o.id, o.company_id, o.order_number, o.status, o.currency,
         o.created_at, o.updated_at,
         -- Older orders leave VAT off their own total but not the invoice's.
         GREATEST(o.total_minor, COALESCE((
           SELECT max(i.total_minor) FROM invoices i
           WHERE i.order_id = o.id AND i.type = 'invoice' AND i.status <> 'void'
         ), 0)) AS total_minor,
         COALESCE((
           SELECT sum(p.amount_minor) FROM payments p
           WHERE p.order_id = o.id AND p.status = 'succeeded'
         ), 0) AS paid_minor,
         COALESCE((
           SELECT sum(r.amount_minor) FROM refunds r WHERE r.order_id = o.id
         ), 0) AS refunded_minor,
         COALESCE((
           SELECT sum(e.amount_minor) FROM store_credit_entries e
           WHERE e.order_id = o.id AND e.amount_minor > 0
             AND e.kind IN ${movedOff}
         ), 0) AS credited_minor
  FROM orders o
`;

export const HEALTH_CHECKS: HealthCheck[] = [
  // ── Money ───────────────────────────────────────────────────────────
  {
    key: 'invoice-left-draft',
    group: 'money',
    title: 'Paid invoices left as Draft',
    means:
      'The order has been paid but its invoice still reads Draft, so it is missing from invoice reports and money owed.',
    todo: 'Open the order. Any edit to it puts the invoice back out.',
    query: sql`
      SELECT i.id::text AS ref, i.company_id,
             'Invoice ' || COALESCE(i.number, 'with no number') AS label,
             i.total_minor AS amount_minor, i.currency, i.updated_at AS since
      FROM invoices i
      WHERE i.type = 'invoice' AND i.status = 'draft'
        AND i.updated_at < now() - interval '1 hour'
        AND (i.paid_minor > 0 OR EXISTS (
          SELECT 1 FROM payments p
          WHERE p.order_id = i.order_id AND p.status = 'succeeded'
        ))
        AND EXISTS (SELECT 1 FROM invoice_lines l WHERE l.invoice_id = i.id)
    `,
  },
  {
    key: 'invoice-money-mismatch',
    group: 'money',
    title: "Invoices that don't match their payments",
    means:
      "The invoice's status or paid amount disagrees with the payments recorded on it.",
    todo: "Compare the invoice's payments with what it says was paid.",
    query: sql`
      SELECT i.id::text AS ref, i.company_id,
             'Invoice ' || COALESCE(i.number, 'with no number') AS label,
             i.total_minor AS amount_minor, i.currency, i.updated_at AS since
      FROM invoices i
      WHERE i.type = 'invoice' AND i.status NOT IN ('draft', 'void')
        AND i.updated_at < now() - interval '1 hour'
        AND (
          (i.status = 'paid' AND i.balance_minor <> 0)
          OR (i.status = 'partially_paid'
              AND (i.balance_minor <= 0 OR i.paid_minor <= 0))
          OR (i.status = 'issued' AND i.paid_minor > 0)
          -- Money kept as store credit may still be counted in the
          -- allocations, so up to that much more is fine.
          OR COALESCE((
            SELECT sum(a.amount_minor) FROM payment_allocations a
            WHERE a.invoice_id = i.id AND a.status = 'applied'
          ), 0) - i.paid_minor NOT BETWEEN 0 AND COALESCE((
            SELECT sum(e.amount_minor) FROM store_credit_entries e
            WHERE e.order_id = i.order_id AND e.amount_minor > 0
              AND e.kind IN ${movedOff}
          ), 0)
        )
    `,
  },
  {
    key: 'paid-order-waiting',
    group: 'money',
    title: 'Paid orders still waiting for payment',
    means:
      'The money has come in, but the order still says it is waiting, so it may never be sent.',
    todo: "Check the order's payments, then move it on.",
    query: sql`
      SELECT m.id::text AS ref, m.company_id, 'Order ' || m.order_number AS label,
             m.paid_minor AS amount_minor, m.currency, m.updated_at AS since
      FROM (${ORDER_MONEY}) m
      WHERE m.status IN ('draft', 'pending_payment', 'pending_whatsapp')
        AND m.total_minor > 0
        AND m.paid_minor - m.refunded_minor - m.credited_minor >= m.total_minor
        AND m.updated_at < now() - interval '1 hour'
    `,
  },
  {
    key: 'overpaid-order',
    group: 'money',
    title: 'Overpaid orders with nothing given back',
    means:
      'The customer paid more than the order came to, and it was neither refunded nor kept as store credit.',
    todo: 'Ask the merchant whether to refund it or keep it as store credit.',
    query: sql`
      SELECT m.id::text AS ref, m.company_id, 'Order ' || m.order_number AS label,
             m.paid_minor - m.refunded_minor - m.credited_minor - m.total_minor
               AS amount_minor,
             m.currency, m.updated_at AS since
      FROM (${ORDER_MONEY}) m
      WHERE m.status IN ('paid', 'awaiting_dispatch', 'fulfilled')
        AND m.created_at > now() - interval '90 days'
        AND m.updated_at < now() - interval '1 hour'
        AND m.paid_minor - m.refunded_minor - m.credited_minor
              > m.total_minor + 100
    `,
  },
  {
    key: 'payment-unattached',
    group: 'money',
    title: 'Payments linked to no order or invoice',
    means: 'Money was recorded, but nothing says what it was for.',
    todo: 'Find the order it belongs to with the merchant.',
    query: sql`
      SELECT p.id::text AS ref, p.company_id,
             'Payment ' || COALESCE(NULLIF(p.reference, ''), left(p.id::text, 8))
               AS label,
             p.amount_minor, p.currency, p.created_at AS since
      FROM payments p
      WHERE p.status = 'succeeded' AND p.order_id IS NULL
        AND p.invoice_id IS NULL
        AND p.created_at BETWEEN now() - interval '30 days'
                             AND now() - interval '1 hour'
        AND NOT EXISTS (
          SELECT 1 FROM payment_allocations a WHERE a.payment_id = p.id
        )
    `,
  },
  {
    key: 'online-payment-unfinished',
    group: 'money',
    title: 'Online payments that need a look',
    means:
      'A card payment was taken twice, or taken without an order to put it on.',
    todo: 'Look the payment up with the provider, then refund it or make the order.',
    query: sql`
      SELECT a.id::text AS ref, a.company_id,
             'Payment ' || a.reference AS label,
             a.amount_minor, a.currency, a.created_at AS since
      FROM checkout_payment_attempts a
      -- Nothing marks one as dealt with, so they drop off after a month.
      WHERE a.updated_at BETWEEN now() - interval '30 days'
                             AND now() - interval '1 hour'
        AND (a.status IN ('needs_review', 'duplicate')
          OR (a.status = 'paid' AND a.order_id IS NULL))
      UNION ALL
      SELECT b.id::text, b.company_id, 'Booking payment ' || b.reference,
             b.amount_minor, b.currency, b.created_at
      FROM booking_payment_attempts b
      WHERE b.status = 'needs_review'
        AND b.updated_at > now() - interval '30 days'
    `,
  },
  {
    key: 'payout-stuck',
    group: 'money',
    title: 'Payouts that failed or stalled',
    means: "A merchant's money hasn't reached their bank.",
    todo: 'Check the transfer with the provider and try it again.',
    query: sql`
      SELECT p.id::text AS ref, p.company_id, 'Payout' AS label,
             p.paid_out_minor AS amount_minor, p.currency,
             p.updated_at AS since
      FROM payouts p
      WHERE p.provider = 'wallet'
        AND (p.status = 'failed'
          OR (p.status = 'processing'
              AND p.updated_at < now() - interval '1 day'))
      UNION ALL
      SELECT w.id::text, w.company_id, 'Money due but not released',
             w.amount_minor, w.currency, w.available_at
      FROM merchant_wallet_entries w
      WHERE w.status = 'held' AND w.available_at < now() - interval '2 days'
    `,
  },

  // ── Stock ───────────────────────────────────────────────────────────
  {
    key: 'held-count-off',
    group: 'stock',
    title: "Held stock that doesn't add up",
    means:
      'The number held for orders differs from the orders holding it, so shoppers may see too much or too little.',
    todo: 'Recount the held number from the orders holding it.',
    query: sql`
      SELECT i.id::text AS ref, i.company_id,
             COALESCE(p.name, 'Product') || COALESCE(' (' || v.sku || ')', '')
               AS label,
             NULL::bigint AS amount_minor, NULL::text AS currency,
             i.updated_at AS since
      FROM inventory_items i
      LEFT JOIN product_variants v ON v.id = i.product_variant_id
      LEFT JOIN products p ON p.id = v.product_id
      LEFT JOIN (
        SELECT company_id, location_id, product_variant_id,
               sum(quantity) AS held
        FROM inventory_reservations WHERE status = 'reserved'
        GROUP BY 1, 2, 3
      ) h ON h.company_id = i.company_id AND h.location_id = i.location_id
         AND h.product_variant_id = i.product_variant_id
      WHERE i.reserved <> COALESCE(h.held, 0)
        AND i.updated_at < now() - interval '1 hour'
    `,
  },
  {
    key: 'held-too-long',
    group: 'stock',
    title: 'Stock still held that should be free',
    means:
      'Items are held for an order that is finished or cancelled, or past the time the hold should have ended.',
    todo: 'Check that the job that frees holds is running.',
    query: sql`
      SELECT r.id::text AS ref, r.company_id, 'Order ' || o.order_number AS label,
             NULL::bigint AS amount_minor, NULL::text AS currency,
             COALESCE(r.expires_at, o.updated_at) AS since
      FROM inventory_reservations r
      JOIN orders o ON o.id = r.order_id
      WHERE r.status = 'reserved'
        AND (r.expires_at < now() - interval '1 hour'
          OR (o.status IN ('fulfilled', 'cancelled', 'refunded')
              AND o.updated_at < now() - interval '1 hour'))
    `,
  },
  {
    key: 'stock-below-zero',
    group: 'stock',
    title: 'Stock below zero',
    means: 'More has been sold or moved than the shop had.',
    todo: 'Ask the merchant to count it and correct the number.',
    query: sql`
      SELECT i.id::text AS ref, i.company_id,
             COALESCE(p.name, 'Product') || COALESCE(' (' || v.sku || ')', '')
               AS label,
             NULL::bigint AS amount_minor, NULL::text AS currency,
             i.updated_at AS since
      FROM inventory_items i
      LEFT JOIN product_variants v ON v.id = i.product_variant_id
      LEFT JOIN products p ON p.id = v.product_id
      WHERE i.available < 0 OR i.reserved < 0
    `,
  },

  // ── Plans ───────────────────────────────────────────────────────────
  {
    key: 'plan-past-end',
    group: 'plans',
    title: 'Plans still running after they ended',
    means:
      'The plan or trial is past its end date, but the merchant still has it.',
    todo: 'Check whether they paid, then extend it or let it end.',
    query: sql`
      SELECT s.id::text AS ref, s.company_id,
             CASE WHEN s.status = 'trialing' THEN 'Trial' ELSE 'Plan' END AS label,
             NULL::bigint AS amount_minor, NULL::text AS currency,
             s.current_period_end AS since
      FROM company_subscriptions s
      WHERE s.status IN ('active', 'trialing')
        -- Apple and Google tell us a day or so after they charge.
        AND s.current_period_end < now()
          - CASE WHEN s.billing_provider = 'paystack' THEN interval '2 days'
                 ELSE interval '3 days' END
    `,
  },
  {
    key: 'company-no-plan',
    group: 'plans',
    title: 'Companies with no plan at all',
    means: 'The sign-up finished without a plan, so the admin may not open.',
    todo: 'Give them a trial from their merchant page.',
    query: sql`
      SELECT c.id::text AS ref, c.id AS company_id, 'No plan' AS label,
             NULL::bigint AS amount_minor, NULL::text AS currency,
             c.created_at AS since
      FROM companies c
      WHERE c.created_at < now() - interval '1 day'
        AND NOT EXISTS (
          SELECT 1 FROM company_subscriptions s WHERE s.company_id = c.id
        )
    `,
  },
  {
    key: 'credits-off',
    group: 'plans',
    title: "Credit balances that don't match their history",
    means: "What the merchant sees isn't what their credit history adds up to.",
    todo: "Compare the balance with the last entry in the merchant's credit history.",
    query: sql`
      SELECT b.id::text AS ref, b.company_id,
             b.balance || ' credits, history says ' || l.balance_after AS label,
             NULL::bigint AS amount_minor, NULL::text AS currency,
             l.created_at AS since
      FROM credit_balance b
      JOIN LATERAL (
        SELECT t.balance_after, t.created_at FROM credit_transactions t
        WHERE t.company_id = b.company_id
        ORDER BY t.created_at DESC, t.id DESC LIMIT 1
      ) l ON true
      WHERE b.balance <> l.balance_after
        AND l.created_at < now() - interval '1 hour'
    `,
  },

  // ── Messages ────────────────────────────────────────────────────────
  {
    key: 'campaign-stuck',
    group: 'messages',
    title: "Campaigns that didn't go out",
    means:
      'A campaign failed, stopped partway, or passed its time without being sent.',
    todo: 'Open the campaign with the merchant and see how far it got.',
    query: sql`
      SELECT c.id::text AS ref, c.company_id,
             COALESCE(NULLIF(c.subject, ''), 'Campaign') AS label,
             NULL::bigint AS amount_minor, NULL::text AS currency,
             COALESCE(c.scheduled_at, c.updated_at) AS since
      FROM campaigns c
      WHERE (c.status = 'scheduled'
              AND c.scheduled_at < now() - interval '30 minutes')
         OR (c.status = 'sending' AND c.updated_at < now() - interval '2 hours')
         OR (c.status = 'failed' AND c.updated_at > now() - interval '14 days')
         -- One that couldn't start goes back to draft; the log says so.
         OR (c.status = 'draft' AND EXISTS (
              SELECT 1 FROM audit_logs a
              WHERE a.entity = 'campaign' AND a.entity_id = c.id
                AND a.action = ${SCHEDULED_SEND_FAILED}
                AND a.timestamp > now() - interval '14 days'))
    `,
  },

  // ── Links to other services ─────────────────────────────────────────
  {
    key: 'rates-old',
    group: 'links',
    title: 'Exchange rates out of date',
    means: "Shoppers abroad are seeing prices at an old day's rate.",
    todo: 'Check the exchange rate provider and its key.',
    query: sql`
      SELECT 'exchange-rates' AS ref, NULL::uuid AS company_id,
             'Exchange rates' AS label, NULL::bigint AS amount_minor,
             NULL::text AS currency, max(fetched_at) AS since
      FROM exchange_rates
      HAVING max(fetched_at) IS NULL
          OR max(fetched_at) < now() - interval '2 days'
    `,
  },
  {
    key: 'zoho-errors',
    group: 'links',
    title: "Orders and invoices Zoho didn't take",
    means: "The merchant's Zoho books are missing these.",
    todo: 'Read the error on the order or invoice, then sync it again.',
    query: sql`
      SELECT o.id::text AS ref, o.company_id, 'Order ' || o.order_number AS label,
             o.total_minor AS amount_minor, o.currency, o.updated_at AS since
      FROM orders o
      WHERE o.zoho_sync_error IS NOT NULL
        AND o.updated_at > now() - interval '30 days'
      UNION ALL
      SELECT i.id::text, i.company_id,
             'Invoice ' || COALESCE(i.number, 'with no number'),
             i.total_minor, i.currency, i.updated_at
      FROM invoices i
      WHERE i.zoho_sync_error IS NOT NULL
        AND i.updated_at > now() - interval '30 days'
    `,
  },
];
