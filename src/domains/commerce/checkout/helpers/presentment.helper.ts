import { DISPLAY_MIN_MARKUP_MINOR } from 'src/domains/fx/fx-rates';

/**
 * Converting a checkout into the currency the shopper pays in, when that
 * isn't the store's (a Stripe payment to SalesCenta). Kept free of Nest and
 * the database so it can be tested on its own.
 *
 * Prices end in .99 (2026-10-05): each item's price converts, gains at least
 * the currency's minimum markup, and rounds up to the next .99, so €9.82
 * shows and charges €10.99. That's the price the storefront shows on the
 * product, so the subtotal is the sum of those prices times quantities,
 * not a conversion of the store's subtotal. Shipping rounds up to .99 too,
 * without the markup; a discount converts and rounds down.
 *
 * Tax inside the prices (inclusive) is already in them. Tax added on top
 * (exclusive) is whatever the store's total holds beyond subtotal +
 * shipping - discount, converted and added.
 */

export type StoreTotals = {
  subtotal: number | string | null;
  shippingTotal: number | string | null;
  discountTotal: number | string | null;
  taxTotal: number | string | null;
  total: number | string | null;
};

/** A checkout line: the item's price in the store's currency, and how many. */
export type QuoteLine = {
  unitPrice: number | string | null;
  quantity: number;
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

/**
 * The next price ending in .99 that's at least `minMarkup` above `minor`:
 * 982 with 35 → 1099, 1050 → 1099, 1070 → 1199. Nothing stays nothing.
 */
export function priceEnding99(minor: number, minMarkup = 0): number {
  if (!(minor > 0)) return 0;
  const floor = minor + minMarkup;
  return Math.max(99, Math.ceil((floor - 99) / 100) * 100 + 99);
}

/** An item's price as the shopper sees and pays it, in minor units. */
export function presentedPrice(
  unitPrice: number | string | null,
  currency: string,
  fxRate: number,
): number {
  return priceEnding99(
    convertUp(unitPrice, fxRate),
    DISPLAY_MIN_MARKUP_MINOR[currency] ?? 0,
  );
}

export function quoteCheckout(
  totals: StoreTotals,
  lines: QuoteLine[],
  storeCurrency: string,
  currency: string,
  fxRate: number,
): PresentmentQuote {
  if (!(fxRate > 0) || !Number.isFinite(fxRate)) {
    throw new Error(`No usable rate from ${storeCurrency} to ${currency}`);
  }

  const subtotal = major(totals.subtotal);
  const shipping = major(totals.shippingTotal);
  const discount = major(totals.discountTotal);

  // The lines should add up to the subtotal (the cart sums them); if they
  // somehow don't, price the subtotal as one item rather than drop the gap.
  const linesTotal = lines.reduce(
    (sum, l) => sum + major(l.unitPrice) * l.quantity,
    0,
  );
  const subtotalMinor =
    lines.length > 0 && Math.abs(linesTotal - subtotal) < 0.005
      ? lines.reduce(
          (sum, l) =>
            sum + presentedPrice(l.unitPrice, currency, fxRate) * l.quantity,
          0,
        )
      : presentedPrice(subtotal, currency, fxRate);

  const shippingMinor = priceEnding99(convertUp(shipping, fxRate));
  const discountMinor = Math.min(
    convertDown(discount, fxRate),
    subtotalMinor + shippingMinor,
  );

  const taxOnTop = major(totals.total) - (subtotal + shipping - discount);
  const taxOnTopMinor = taxOnTop >= 0.005 ? convertUp(taxOnTop, fxRate) : 0;

  return {
    currency,
    fxRate,
    subtotalMinor,
    shippingMinor,
    discountMinor,
    taxMinor: convertUp(totals.taxTotal, fxRate),
    totalMinor: subtotalMinor + shippingMinor - discountMinor + taxOnTopMinor,
    storeCurrency,
    storeTotalMinor: Math.round(major(totals.total) * 100),
  };
}
