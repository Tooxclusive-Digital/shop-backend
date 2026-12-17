/**
 * Small pure helpers for the sale receipt (sale-receipt.template.ts), kept
 * apart from the service so they can be tested without a database.
 */

/** 152700.5 -> "152,700.50": receipt lines carry no currency sign. */
export function receiptAmount(minor: number): string {
  return new Intl.NumberFormat('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format((Number(minor) || 0) / 100);
}

/** The total and balance lines carry the currency: "₦152,700.00". */
export function receiptMoney(minor: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-NG', {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format((Number(minor) || 0) / 100);
  } catch {
    return `${currency} ${receiptAmount(minor)}`;
  }
}

/** "17 Dec 2026, 14:32" in the company's time zone (Lagos by default). */
export function receiptDate(at: Date, timeZone?: string | null): string {
  const zone = timeZone || 'Africa/Lagos';
  const fmt = (tz: string) =>
    new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: tz,
    }).format(at);
  try {
    return fmt(zone);
  } catch {
    return fmt('Africa/Lagos');
  }
}

/** "17 Dec" for a payment taken on another day than the receipt's. */
export function receiptDay(at: Date, timeZone?: string | null): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      timeZone: timeZone || 'Africa/Lagos',
    }).format(at);
  } catch {
    return new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
    }).format(at);
  }
}

/**
 * An order line's name is saved as "Product - Variant" ("Silk Pillowcase
 * Set - Ivory / Standard"). The receipt prints the variant on its own line.
 */
export function splitItemName(name: string): {
  title: string;
  variant: string | null;
} {
  const n = String(name ?? '').trim();
  const at = n.lastIndexOf(' - ');
  if (at <= 0) return { title: n, variant: null };
  return { title: n.slice(0, at), variant: n.slice(at + 3) || null };
}

/** "Amaka Okafor" -> "Amaka O.": enough to say who served, no more. */
export function servedByName(
  firstName?: string | null,
  lastName?: string | null,
): string | null {
  const first = String(firstName ?? '').trim();
  const last = String(lastName ?? '').trim();
  if (!first && !last) return null;
  if (!first) return last;
  return last ? `${first} ${last[0].toUpperCase()}.` : first;
}

/** "VAT 7.5% (included)", "VAT 7.5%", or the tax's name alone. */
export function taxLabel(
  name: string | null | undefined,
  rateBps: number | null | undefined,
  inclusive: boolean,
): string {
  const label = String(name ?? '').trim() || 'Tax';
  const rate = Number(rateBps ?? 0);
  const pct = rate > 0 ? ` ${Number((rate / 100).toFixed(2)).toString()}%` : '';
  return `${label}${pct}${inclusive ? ' (included)' : ''}`;
}

/**
 * What a cash payment at the till saves for the receipt: what was handed
 * over and the change given. Nothing when it isn't cash or what was handed
 * over doesn't cover the amount.
 */
/**
 * An order line's price in minor units. The naira column (unit_price,
 * line_total) is set on every line; the *_minor column only on some, and
 * is 0 or null on the rest, so read naira first and fall back to minor.
 */
export function lineAmountMinor(
  major: string | number | null | undefined,
  minor: number | string | null | undefined,
): number {
  if (major !== null && major !== undefined && major !== '') {
    const n = Number(major);
    if (Number.isFinite(n)) return Math.round(n * 100);
  }
  const m = Number(minor ?? 0);
  return Number.isFinite(m) ? m : 0;
}

export function cashTenderedMeta(
  method: string,
  amountMajor: number,
  tenderedMajor: number | null | undefined,
): { cashTenderedMinor: number; changeMinor: number } | null {
  if (method !== 'cash') return null;
  const amountMinor = Math.round(Number(amountMajor) * 100);
  const tenderedMinor = Math.round(Number(tenderedMajor ?? 0) * 100);
  if (!(amountMinor > 0) || !(tenderedMinor >= amountMinor)) return null;
  return {
    cashTenderedMinor: tenderedMinor,
    changeMinor: tenderedMinor - amountMinor,
  };
}
