/**
 * Converting a checkout into the currency the shopper pays in, when that
 * isn't the store's (a Stripe payment to SalesCenta). Kept free of Nest and
 * the database so it can be tested on its own.
 *
 * Every amount rounds up to the minor unit (a discount rounds down), the same
 * rule the storefront uses for its prices, so the shopper is never charged
 * less than the conversion and the checkout matches what they saw.
 *
 * The total converts the checkout's own total, not the sum of the converted
 * lines: with tax-inclusive prices the tax is already inside the subtotal,
 * so adding the parts would double-count it. The parts are for display, and
 * can differ from the total by a penny.
 */

export type StoreTotals = {
  subtotal: number | string | null;
  shippingTotal: number | string | null;
  discountTotal: number | string | null;
  taxTotal: number | string | null;
  total: number | string | null;
};

export type PresentmentQuote = {
  currency: string;
  /** Units of `currency` per one unit of the store's currency, margin included. */
  fxRate: number;
  subtotalMinor: number;
  shippingMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
  storeCurrency: string;
  /** The checkout total in the store's currency, as the order will record it. */
  storeTotalMinor: number;
};

// Float products like 100 × 0.5 × 100 can land a hair above a whole number;
// without the tolerance that hair would round up a penny.
const EPSILON = 1e-6;

const major = (value: number | string | null) => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

export function convertUp(amount: number | string | null, rate: number) {
  const minor = major(amount) * rate * 100;
  return minor > 0 ? Math.ceil(minor - EPSILON) : 0;
}

export function convertDown(amount: number | string | null, rate: number) {
  const minor = major(amount) * rate * 100;
  return minor > 0 ? Math.floor(minor + EPSILON) : 0;
}

export function quoteCheckout(
  totals: StoreTotals,
  storeCurrency: string,
  currency: string,
  fxRate: number,
): PresentmentQuote {
  if (!(fxRate > 0) || !Number.isFinite(fxRate)) {
    throw new Error(`No usable rate from ${storeCurrency} to ${currency}`);
  }

  return {
    currency,
    fxRate,
    subtotalMinor: convertUp(totals.subtotal, fxRate),
    shippingMinor: convertUp(totals.shippingTotal, fxRate),
    discountMinor: convertDown(totals.discountTotal, fxRate),
    taxMinor: convertUp(totals.taxTotal, fxRate),
    totalMinor: convertUp(totals.total, fxRate),
    storeCurrency,
    storeTotalMinor: Math.round(major(totals.total) * 100),
  };
}
