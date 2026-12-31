import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  invoices,
  orderEvents,
  paymentAllocations,
  payments,
} from 'src/infrastructure/drizzle/schema';
import { MOVED_OFF_ORDER } from 'src/domains/customers/store-credit/moved-off-order';
import { paymentMethodInSentence } from './payment-method-label';

/**
 * An order's payments that pay no invoice yet go towards its invoice.
 *
 * A bank transfer confirmed on the order, a card payment at checkout, a
 * till or manual payment recorded on the order: each is a payment on the
 * order with no invoice. When the order's invoice was issued later it
 * started at nothing paid, so the same money was recorded again on the
 * invoice and the order held two payments (seen 2026-12-08).
 *
 * So whenever an invoice is issued, an order payment is confirmed while
 * its invoice is out, or a payment is about to be recorded on an invoice,
 * the order's unapplied payments are applied to it first: oldest first, up
 * to its balance. A payment linked only to a void invoice counts as
 * unapplied (its invoice was replaced).
 *
 * Money already kept as the customer's store credit stays out of it: it
 * looks unapplied, but applying it would give it to them twice.
 */

export type UnappliedOrderPayment = {
  id: string;
  method: string;
  /** What's left of it after its allocations to invoices that aren't void. */
  unappliedMinor: number;
  confirmedAt: Date | null;
};

export type AppliedOrderPayment = UnappliedOrderPayment & {
  appliedMinor: number;
};

/** How much of each payment goes to the invoice: oldest first, up to the
 * balance. */
export function planOrderPaymentAllocations(
  oldestFirst: UnappliedOrderPayment[],
  invoiceRemainingMinor: number,
): AppliedOrderPayment[] {
  const out: AppliedOrderPayment[] = [];
  let left = Math.max(0, Math.trunc(invoiceRemainingMinor));
  for (const p of oldestFirst) {
    if (left <= 0) break;
    const take = Math.min(left, Math.max(0, Math.trunc(p.unappliedMinor)));
    if (take <= 0) continue;
    out.push({ ...p, appliedMinor: take });
    left -= take;
  }
  return out;
}

const rowsOf = (res: any): any[] => res?.rows ?? res ?? [];

const dayOf = (d: Date) =>
  new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Africa/Lagos',
  }).format(d);

const moneyIn = (currency: string) => (minor: number) =>
  new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: currency || 'NGN',
    currencyDisplay: 'narrowSymbol',
  }).format(minor / 100);

/** "the bank transfer payment of ₦145,000.00 from 8 Dec 2026", or "2
 * earlier payments on the order (₦290,000.00)". */
export function describeAppliedOrderPayments(
  applied: AppliedOrderPayment[],
  currency: string,
): string {
  const money = moneyIn(currency);
  if (applied.length === 1) {
    const p = applied[0];
    return (
      `the ${paymentMethodInSentence(p.method)} payment of ${money(p.appliedMinor)}` +
      (p.confirmedAt ? ` from ${dayOf(p.confirmedAt)}` : '')
    );
  }
  const total = applied.reduce((s, p) => s + p.appliedMinor, 0);
  return `${applied.length} earlier payments on the order (${money(total)})`;
}

/**
 * Applies the order's unapplied payments to this invoice, in the caller's
 * transaction. Does nothing for a draft, void or paid invoice, a credit
 * note, or an invoice with no order. Returns what it applied.
 */
export async function applyOrderPaymentsToInvoiceTx(
  tx: any,
  args: { companyId: string; invoiceId: string; userId?: string | null },
): Promise<{
  appliedMinor: number;
  applied: AppliedOrderPayment[];
  currency: string;
}> {
  const { companyId, invoiceId } = args;
  const none = {
    appliedMinor: 0,
    applied: [] as AppliedOrderPayment[],
    currency: 'NGN',
  };

  const [inv] = rowsOf(
    await tx.execute(sql`
      SELECT id, order_id, type, status, currency, number,
             total_minor, paid_minor
      FROM invoices
      WHERE id = ${invoiceId} AND company_id = ${companyId}
      FOR UPDATE
    `),
  );
  if (!inv?.order_id) return none;
  if (inv.type !== 'invoice') return none;
  if (inv.status === 'draft' || inv.status === 'void') return none;

  const totalMinor = Number(inv.total_minor ?? 0);
  const paidMinor = Number(inv.paid_minor ?? 0);
  const remaining = totalMinor - paidMinor;
  if (remaining <= 0) return none;

  const candidates: UnappliedOrderPayment[] = rowsOf(
    await tx.execute(sql`
      SELECT p.id, p.method,
             COALESCE(p.confirmed_at, p.created_at) AS confirmed_at,
             p.amount_minor - COALESCE((
               SELECT SUM(a.amount_minor)
               FROM payment_allocations a
               JOIN invoices i ON i.id = a.invoice_id
               WHERE a.payment_id = p.id
                 AND a.status = 'applied'
                 AND i.status <> 'void'
             ), 0) AS unapplied_minor
      FROM payments p
      WHERE p.company_id = ${companyId}
        AND p.order_id = ${inv.order_id}
        AND p.status = 'succeeded'
        AND COALESCE(p.currency, ${inv.currency}) = ${inv.currency}
      ORDER BY COALESCE(p.confirmed_at, p.created_at), p.id
    `),
  )
    .map((r) => ({
      id: String(r.id),
      method: String(r.method),
      unappliedMinor: Number(r.unapplied_minor ?? 0),
      confirmedAt: r.confirmed_at ? new Date(r.confirmed_at) : null,
    }))
    .filter((p) => p.unappliedMinor > 0);

  if (!candidates.length) return none;

  // What went to store credit from this order, less the part this invoice's
  // allocations still count (lowering a paid order leaves them as they were).
  const [credit] = rowsOf(
    await tx.execute(sql`
      SELECT GREATEST(
        COALESCE((
          SELECT SUM(e.amount_minor)
          FROM store_credit_entries e
          WHERE e.company_id = ${companyId}
            AND e.order_id = ${inv.order_id}
            AND e.kind IN (${sql.join(
              MOVED_OFF_ORDER.map((kind) => sql`${kind}`),
              sql`, `,
            )})
        ), 0) - GREATEST(COALESCE((
          SELECT SUM(a.amount_minor)
          FROM payment_allocations a
          WHERE a.invoice_id = ${invoiceId}
            AND a.status = 'applied'
        ), 0) - ${paidMinor}, 0),
        0
      ) AS kept_minor
    `),
  );
  const available =
    candidates.reduce((s, p) => s + p.unappliedMinor, 0) -
    Number(credit?.kept_minor ?? 0);

  const applied = planOrderPaymentAllocations(
    candidates,
    Math.min(remaining, available),
  );
  if (!applied.length) return none;

  for (const p of applied) {
    await tx
      .insert(paymentAllocations)
      .values({
        companyId,
        paymentId: p.id,
        invoiceId,
        status: 'applied',
        amountMinor: p.appliedMinor,
        createdByUserId: args.userId ?? null,
      } as any)
      .execute();
    // The payment now names its invoice, as one recorded on it does.
    await tx
      .update(payments)
      .set({ invoiceId } as any)
      .where(and(eq(payments.id, p.id), isNull(payments.invoiceId)))
      .execute();
  }

  const appliedMinor = applied.reduce((s, p) => s + p.appliedMinor, 0);
  const newPaid = paidMinor + appliedMinor;
  const newBalance = Math.max(totalMinor - newPaid, 0);
  await tx
    .update(invoices)
    .set({
      paidMinor: newPaid,
      balanceMinor: newBalance,
      status: newBalance === 0 ? 'paid' : 'partially_paid',
      updatedAt: new Date(),
    } as any)
    .where(eq(invoices.id, invoiceId))
    .execute();

  const currency = inv.currency || 'NGN';
  const money = moneyIn(currency);
  await tx.insert(orderEvents).values(
    applied.map((p) => ({
      companyId,
      orderId: inv.order_id,
      type: 'payment_applied',
      fromStatus: null,
      toStatus: null,
      actorUserId: args.userId ?? null,
      message:
        `${money(p.appliedMinor)} of the ${paymentMethodInSentence(p.method)} payment` +
        `${p.confirmedAt ? ` from ${dayOf(p.confirmedAt)}` : ''}` +
        ` applied to invoice ${inv.number ?? ''}`.trimEnd() +
        (newBalance === 0 ? ', which is now paid' : ''),
      meta: { paymentId: p.id, invoiceId, amountMinor: p.appliedMinor },
    })) as any,
  );

  return { appliedMinor, applied, currency };
}

/**
 * After a payment on the order: its open invoice (issued or part paid),
 * if it has one, takes the order's unapplied payments.
 */
export async function applyOrderPaymentsToOpenInvoiceTx(
  tx: any,
  args: { companyId: string; orderId: string; userId?: string | null },
): Promise<{ appliedMinor: number }> {
  const open = rowsOf(
    await tx.execute(sql`
      SELECT id FROM invoices
      WHERE company_id = ${args.companyId}
        AND order_id = ${args.orderId}
        AND type = 'invoice'
        AND status IN ('issued', 'partially_paid')
      ORDER BY issued_at NULLS LAST, created_at
    `),
  );
  let appliedMinor = 0;
  for (const row of open) {
    const r = await applyOrderPaymentsToInvoiceTx(tx, {
      companyId: args.companyId,
      invoiceId: String(row.id),
      userId: args.userId,
    });
    appliedMinor += r.appliedMinor;
  }
  return { appliedMinor };
}
