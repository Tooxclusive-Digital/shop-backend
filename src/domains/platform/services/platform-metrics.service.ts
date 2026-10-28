import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { ExchangeRatesService } from 'src/domains/fx/exchange-rates.service';
import {
  COMPLETED_ORDER_STATUSES,
  DEAD_ORDER_STATUSES,
  ISSUED_INVOICE_STATUSES,
  monthsBetween,
  mrrByMonth,
} from './platform-metrics.calc';

export type MetricsMonth = {
  month: string;
  ordersTaken: number;
  ordersFulfilled: number;
  fulfilledValue: number;
  payments: number;
  /** Value of invoices issued that month; shown, never added to sales. */
  invoiced: number;
  quotes: number;
  signups: number;
  mrr: number;
};

/** Money is in whole naira; other currencies are converted at today's rate. */
export type PlatformMetricsOverview = {
  asOf: string;
  currentMonth: string;
  months: MetricsMonth[];
  totals: {
    payments: number;
    paymentCount: number;
    fulfilledValue: number;
    ordersFulfilled: number;
    ordersTaken: number;
    quotes: number;
    quotesConverted: number;
    invoices: number;
    /**
     * What issued invoices are for, and what has been paid against them.
     * Every invoice is raised from an order, so this is its own figure,
     * never added to payments or fulfilled orders.
     */
    invoicedValue: number;
    invoiceCollected: number;
    invoiceOutstanding: number;
    merchants: number;
    payingMerchants: number;
    customers: number;
    mrr: number;
    platformRevenue: number;
    /** Share of payments from the merchant with the most, 0–1. */
    topMerchantShare: number;
  };
  channels: { channel: string; ordersTaken: number; fulfilledValue: number }[];
  ngnPerGbp: number | null;
  ratesUpdatedAt: string | null;
  /** Currencies with no stored rate; their amounts are left out. */
  unconvertedCurrencies: string[];
};

const TZ = 'Africa/Lagos';

// Real merchants: not demo stores, not deleted.
const INCLUDED = sql`(select id from companies where not is_demo and deleted_at is null)`;

const list = (values: string[]) =>
  sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  );

const lagosMonth = (column: SQL) =>
  sql`to_char(date_trunc('month', ${column} at time zone ${TZ}), 'YYYY-MM')`;

/**
 * Platform-wide business figures for the support app's dashboard: what
 * merchants run through SalesCenta and what SalesCenta itself earns.
 * Owner-only there; the counting rules live in platform-metrics.calc.
 */
@Injectable()
export class PlatformMetricsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly fx: ExchangeRatesService,
  ) {}

  async overview(): Promise<PlatformMetricsOverview> {
    const [
      payments,
      orders,
      invoices,
      quotes,
      signups,
      paymentsByCompany,
      subscriptions,
      counts,
    ] = await Promise.all([
      this.rows<{
        month: string;
        currency: string;
        n: number;
        amount_minor: string;
      }>(sql`
        SELECT ${lagosMonth(sql`coalesce(p.received_at, p.confirmed_at, p.created_at)`)} AS month,
               p.currency, count(*)::int AS n, coalesce(sum(p.amount_minor), 0)::bigint AS amount_minor
        FROM payments p
        WHERE p.status = 'succeeded' AND p.company_id IN ${INCLUDED}
        GROUP BY 1, 2
      `),
      this.rows<{
        month: string;
        currency: string;
        channel: string;
        status: string;
        n: number;
        total: string;
      }>(sql`
        SELECT ${lagosMonth(sql`o.created_at`)} AS month,
               o.currency, o.channel, o.status, count(*)::int AS n, coalesce(sum(o.total), 0) AS total
        FROM orders o
        WHERE o.created_at IS NOT NULL AND o.company_id IN ${INCLUDED}
        GROUP BY 1, 2, 3, 4
      `),
      this.rows<{
        month: string;
        currency: string;
        n: number;
        total_minor: string;
        paid_minor: string;
      }>(sql`
        SELECT ${lagosMonth(sql`coalesce(i.issued_at, i.created_at)`)} AS month,
               i.currency, count(*)::int AS n,
               coalesce(sum(i.total_minor), 0)::bigint AS total_minor,
               coalesce(sum(i.paid_minor), 0)::bigint AS paid_minor
        FROM invoices i
        WHERE i.type = 'invoice' AND i.status::text IN (${list(ISSUED_INVOICE_STATUSES)})
          AND i.company_id IN ${INCLUDED}
        GROUP BY 1, 2
      `),
      this.rows<{ month: string; n: number; converted: number }>(sql`
        SELECT ${lagosMonth(sql`q.created_at`)} AS month, count(*)::int AS n,
               (count(*) FILTER (WHERE q.status = 'converted'))::int AS converted
        FROM quote_requests q
        WHERE q.deleted_at IS NULL AND q.company_id IN ${INCLUDED}
        GROUP BY 1
      `),
      this.rows<{ month: string; n: number }>(sql`
        SELECT ${lagosMonth(sql`c.created_at`)} AS month, count(*)::int AS n
        FROM companies c
        WHERE c.id IN ${INCLUDED}
        GROUP BY 1
      `),
      this.rows<{
        company_id: string;
        currency: string;
        amount_minor: string;
      }>(sql`
        SELECT p.company_id, p.currency, coalesce(sum(p.amount_minor), 0)::bigint AS amount_minor
        FROM payments p
        WHERE p.status = 'succeeded' AND p.company_id IN ${INCLUDED}
        GROUP BY 1, 2
      `),
      this.rows<{
        company_id: string;
        type: string;
        amount_ngn: number;
        paid_at: string | null;
        period_start: string | null;
        period_end: string | null;
      }>(sql`
        SELECT s.company_id, s.type::text AS type, s.amount_ngn, s.paid_at, s.period_start, s.period_end
        FROM subscription_invoices s
        WHERE s.status = 'paid' AND s.company_id IN ${INCLUDED}
      `),
      this.rows<{ paying: number; customers: number }>(sql`
        SELECT
          (SELECT count(*)::int FROM company_subscriptions cs
            JOIN subscription_plans sp ON sp.id = cs.plan_id
            WHERE cs.company_id IN ${INCLUDED} AND cs.status = 'active' AND sp.monthly_price_ngn > 0) AS paying,
          (SELECT count(*)::int FROM customers cu WHERE cu.company_id IN ${INCLUDED}) AS customers
      `),
    ]);

    // ── Currency ──────────────────────────────────────────────────────────
    const foreign = new Set(
      [...payments, ...orders, ...invoices, ...paymentsByCompany]
        .map((r) => r.currency)
        .filter((c) => c && c !== 'NGN'),
    );
    const { rates, updatedAt } = await this.fx.getDisplayRates('NGN', [
      ...foreign,
      'GBP',
    ]);
    const unconverted = new Set<string>();
    const toNgn = (amount: number, currency: string) => {
      if (currency === 'NGN') return amount;
      // rates[c] is units of c per naira.
      if (rates[currency]) return amount / rates[currency];
      unconverted.add(currency);
      return 0;
    };

    // ── Months ────────────────────────────────────────────────────────────
    const currentMonth = new Intl.DateTimeFormat('en-CA', {
      timeZone: TZ,
      year: 'numeric',
      month: '2-digit',
    })
      .format(new Date())
      .slice(0, 7);
    const firstMonth =
      [...orders, ...payments].map((r) => r.month).sort()[0] ?? currentMonth;
    const keys = monthsBetween(firstMonth, currentMonth);
    const byMonth = new Map<string, MetricsMonth>(
      keys.map((month) => [
        month,
        {
          month,
          ordersTaken: 0,
          ordersFulfilled: 0,
          fulfilledValue: 0,
          payments: 0,
          invoiced: 0,
          quotes: 0,
          signups: 0,
          mrr: 0,
        },
      ]),
    );

    // ── Payments ──────────────────────────────────────────────────────────
    let paymentCount = 0;
    for (const r of payments) {
      const m = byMonth.get(r.month);
      if (!m) continue;
      m.payments += toNgn(Number(r.amount_minor) / 100, r.currency);
      paymentCount += r.n;
    }

    // ── Invoices (kobo) ───────────────────────────────────────────────────
    let invoicedValue = 0;
    let invoiceCollected = 0;
    for (const r of invoices) {
      const value = toNgn(Number(r.total_minor) / 100, r.currency);
      invoicedValue += value;
      invoiceCollected += toNgn(Number(r.paid_minor) / 100, r.currency);
      const m = byMonth.get(r.month);
      if (m) m.invoiced += value;
    }

    // ── Orders ────────────────────────────────────────────────────────────
    const channels = new Map<
      string,
      { ordersTaken: number; fulfilledValue: number }
    >();
    for (const r of orders) {
      const m = byMonth.get(r.month);
      if (!m || DEAD_ORDER_STATUSES.includes(r.status)) continue;
      const ch = channels.get(r.channel) ?? {
        ordersTaken: 0,
        fulfilledValue: 0,
      };
      channels.set(r.channel, ch);
      m.ordersTaken += r.n;
      ch.ordersTaken += r.n;
      if (!COMPLETED_ORDER_STATUSES.includes(r.status)) continue;
      const value = toNgn(Number(r.total), r.currency);
      m.ordersFulfilled += r.n;
      m.fulfilledValue += value;
      ch.fulfilledValue += value;
    }

    // ── Quotes and sign-ups ───────────────────────────────────────────────
    for (const r of quotes) {
      const m = byMonth.get(r.month);
      if (m) m.quotes += r.n;
    }
    for (const r of signups) {
      const m = byMonth.get(r.month);
      if (m) m.signups += r.n;
    }

    // ── SalesCenta's own revenue ──────────────────────────────────────────
    const mrr = mrrByMonth(
      subscriptions
        .filter((s) => s.type === 'subscription')
        .map((s) => ({
          companyId: s.company_id,
          amountNgn: Number(s.amount_ngn),
          paidAt: s.paid_at ? new Date(s.paid_at) : null,
          periodStart: s.period_start ? new Date(s.period_start) : null,
          periodEnd: s.period_end ? new Date(s.period_end) : null,
        })),
      keys,
      new Date(),
    );
    for (const [month, value] of Object.entries(mrr)) {
      const m = byMonth.get(month);
      if (m) m.mrr = Math.round(value);
    }

    // ── Concentration ─────────────────────────────────────────────────────
    const perCompany = new Map<string, number>();
    for (const r of paymentsByCompany) {
      perCompany.set(
        r.company_id,
        (perCompany.get(r.company_id) ?? 0) +
          toNgn(Number(r.amount_minor) / 100, r.currency),
      );
    }
    const companyTotals = [...perCompany.values()];
    const allPayments = companyTotals.reduce((a, b) => a + b, 0);

    const months = [...byMonth.values()];
    const sum = (pick: (m: MetricsMonth) => number) =>
      months.reduce((a, m) => a + pick(m), 0);

    return {
      asOf: new Date().toISOString(),
      currentMonth,
      months,
      totals: {
        payments: sum((m) => m.payments),
        paymentCount,
        fulfilledValue: sum((m) => m.fulfilledValue),
        ordersFulfilled: sum((m) => m.ordersFulfilled),
        ordersTaken: sum((m) => m.ordersTaken),
        // All quotes, including any before the first order or payment.
        quotes: quotes.reduce((a, r) => a + r.n, 0),
        quotesConverted: quotes.reduce((a, r) => a + r.converted, 0),
        invoices: invoices.reduce((a, r) => a + r.n, 0),
        invoicedValue,
        invoiceCollected,
        invoiceOutstanding: invoicedValue - invoiceCollected,
        merchants: signups.reduce((a, r) => a + r.n, 0),
        payingMerchants: counts[0]?.paying ?? 0,
        customers: counts[0]?.customers ?? 0,
        mrr: byMonth.get(currentMonth)?.mrr ?? 0,
        platformRevenue: subscriptions.reduce(
          (a, s) => a + Number(s.amount_ngn),
          0,
        ),
        topMerchantShare: allPayments
          ? Math.max(...companyTotals) / allPayments
          : 0,
      },
      channels: [...channels.entries()]
        .map(([channel, v]) => ({ channel, ...v }))
        .sort((a, b) => b.ordersTaken - a.ordersTaken),
      ngnPerGbp: rates.GBP ? 1 / rates.GBP : null,
      ratesUpdatedAt: updatedAt ? updatedAt.toISOString() : null,
      unconvertedCurrencies: [...unconverted],
    };
  }

  private async rows<T>(query: SQL): Promise<T[]> {
    const res = await this.db.execute(query);
    return (
      Array.isArray(res) ? res : ((res as { rows?: T[] }).rows ?? [])
    ) as T[];
  }
}
