/**
 * Counting rules for the platform metrics dashboard. They match the Global
 * Talent evidence PDF (docs/global-talent), so the two never disagree.
 *
 * Only money that moved is counted as value: payments recorded and orders
 * fulfilled. Invoices are raised from orders, so their values are not added
 * on top, and nothing still awaiting payment counts — production holds a
 * ₦1.14B unpaid order and ₦1.25B of unpaid invoices that look like entry
 * errors, and an "invoiced" total would be mostly those.
 */

/** Orders whose money has moved, or that are about to leave the warehouse. */
export const COMPLETED_ORDER_STATUSES = [
  'fulfilled',
  'paid',
  'awaiting_dispatch',
];

/** Orders that never became a sale; left out of "orders taken". */
export const DEAD_ORDER_STATUSES = [
  'cancelled',
  'draft',
  'void',
  'expired',
  'failed',
  'duplicate',
  'superseded',
];

export const ISSUED_INVOICE_STATUSES = ['issued', 'partially_paid', 'paid'];

const DAY_MS = 24 * 60 * 60 * 1000;

/** "2026-10" for a date, in UTC. */
export function monthKey(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function addMonths(key: string, n: number): string {
  const [y, m] = key.split('-').map(Number);
  return monthKey(new Date(Date.UTC(y, m - 1 + n, 1)));
}

/** Every month from `from` to `to`, both included. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let k = from; k <= to; k = addMonths(k, 1)) out.push(k);
  return out;
}

export type SubscriptionPayment = {
  companyId: string;
  amountNgn: number;
  paidAt: Date | null;
  periodStart: Date | null;
  periodEnd: Date | null;
};

/**
 * Monthly recurring revenue as it stood at the end of each month, or at
 * `now` for the month in progress: every subscription paid for at that
 * moment, at its monthly rate (a quarterly payment counts a third). A
 * payment with no period covers one calendar month from when it was paid
 * (not 30 days, which would leave a monthly payer uncounted on the 31st).
 * Free (₦0) renewals add nothing.
 *
 * A merchant counts once, at their newest active payment: a renewal or
 * plan change that starts before the previous period ends replaces it
 * rather than adding to it.
 *
 * Measured at a point rather than spread over a period, so a merchant who
 * subscribes today counts in this month's figure straight away.
 */
export function mrrByMonth(
  payments: SubscriptionPayment[],
  months: string[],
  now: Date,
): Record<string, number> {
  const periods = payments.flatMap((p) => {
    const startAt = p.periodStart ?? p.paidAt;
    if (!(p.amountNgn > 0) || !startAt) return [];
    const start = startAt.getTime();
    const oneMonthOn = new Date(start);
    oneMonthOn.setUTCMonth(oneMonthOn.getUTCMonth() + 1);
    const end = p.periodEnd ? p.periodEnd.getTime() : oneMonthOn.getTime();
    const monthsPaid = Math.max(
      1,
      Math.round((end - start) / (30.44 * DAY_MS)),
    );
    return [
      { companyId: p.companyId, start, end, monthly: p.amountNgn / monthsPaid },
    ];
  });

  return Object.fromEntries(
    months.map((k) => {
      const [y, m] = k.split('-').map(Number);
      const at = Math.min(Date.UTC(y, m, 1) - 1, now.getTime());
      const newest = new Map<string, { start: number; monthly: number }>();
      for (const p of periods) {
        if (p.start > at || at >= p.end) continue;
        const current = newest.get(p.companyId);
        if (!current || p.start > current.start) newest.set(p.companyId, p);
      }
      const value = [...newest.values()].reduce((a, p) => a + p.monthly, 0);
      return [k, value];
    }),
  );
}
