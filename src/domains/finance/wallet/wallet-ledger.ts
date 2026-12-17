/**
 * Rules for what SalesCenta owes merchants on sales it made as the seller
 * (docs/sell-abroad/plan.md), kept free of Nest and the database so they
 * can be tested on their own.
 */

/** SalesCenta's commission on these sales: 1%, decided 2026-10-05. */
export const SELLER_COMMISSION_BPS = 100;

/**
 * Days a sale is held after the order is fulfilled before it can be paid
 * out: the window a shopper abroad (UK consumer law) can cancel in, so a
 * refund can still come out of the merchant's balance before money leaves.
 */
export const HOLD_DAYS = 14;

/** Smaller balances wait for the next run, so a transfer fee isn't paid on a few naira. */
export const MIN_PAYOUT_MINOR = 100_000; // ₦1,000

/** The commission on a sale, in the same minor units. */
export function commissionMinor(
  saleMinor: number,
  bps = SELLER_COMMISSION_BPS,
): number {
  if (!Number.isFinite(saleMinor) || saleMinor <= 0) return 0;
  return Math.round((saleMinor * bps) / 10_000);
}

/**
 * Orders fulfilled at or before this are past their hold. The order's own
 * fulfilledAt decides, so a sale that's paid but never fulfilled is never
 * paid out.
 */
export function releaseCutoff(now: Date): Date {
  return new Date(now.getTime() - HOLD_DAYS * 24 * 60 * 60 * 1000);
}

/**
 * Paystack transfer references are 16–50 characters of lowercase letters,
 * digits, - and _. A UUID after this prefix is exactly 50, and unique.
 */
export function transferReferenceFor(payoutId: string): string {
  return `wallet-payout-${payoutId}`.toLowerCase();
}

export type BalanceRow = {
  status: string;
  amountMinor: number;
  payoutId: string | null;
};

export type WalletBalances = {
  /** Waiting out the hold. */
  heldMinor: number;
  /** Can go in the next payout run. Can be negative after a refund. */
  availableMinor: number;
  /** Claimed by a payout that hasn't been paid yet. */
  inPayoutMinor: number;
  /** Paid out to the merchant. */
  paidMinor: number;
};

export function summarize(rows: BalanceRow[]): WalletBalances {
  const totals: WalletBalances = {
    heldMinor: 0,
    availableMinor: 0,
    inPayoutMinor: 0,
    paidMinor: 0,
  };
  for (const row of rows) {
    const amount = Number(row.amountMinor) || 0;
    if (row.status === 'held') totals.heldMinor += amount;
    else if (row.status === 'paid') totals.paidMinor += amount;
    else if (row.status === 'available') {
      if (row.payoutId) totals.inPayoutMinor += amount;
      else totals.availableMinor += amount;
    }
  }
  return totals;
}

export type RunEntry = {
  id: string;
  kind: string;
  amountMinor: number;
  paymentId: string | null;
};

/**
 * What a payout run pays: the net of its entries, with sales, commission
 * and anything else (refunds, chargebacks, adjustments) shown apart.
 */
export function runTotals(entries: RunEntry[]) {
  let salesMinor = 0;
  let commissionMinor = 0;
  let otherMinor = 0;
  let itemCount = 0;
  for (const e of entries) {
    const amount = Number(e.amountMinor) || 0;
    if (e.kind === 'sale') {
      salesMinor += amount;
      itemCount += 1;
    } else if (e.kind === 'commission') commissionMinor += amount;
    else otherMinor += amount;
  }
  return {
    salesMinor,
    // Stored positive, as the payouts table records fees.
    commissionMinor: -commissionMinor,
    deductionsMinor: -otherMinor,
    netMinor: salesMinor + commissionMinor + otherMinor,
    itemCount,
  };
}
