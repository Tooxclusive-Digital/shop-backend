/**
 * Exchange-rate maths and provider parsing, kept free of Nest and the
 * database so it can be tested on its own.
 */

/** Rates as the provider quotes them: units of each currency per one
 * unit of `base`. */
export type QuotedRates = {
  base: string;
  rates: Record<string, number>;
  publishedAt: Date | null;
};

const CODE = /^[A-Z]{3}$/;

export function isCurrencyCode(value: unknown): value is string {
  return typeof value === 'string' && CODE.test(value);
}

/**
 * Parses ExchangeRate-API's `/latest/{base}` response.
 * https://www.exchangerate-api.com/docs/standard-requests
 *
 * Throws on an error response or a malformed body rather than returning
 * an empty set: the caller keeps the rates it already has, and a refresh
 * that silently "succeeded" with nothing would wipe the display currency
 * off every storefront that uses it.
 */
export function parseExchangeRateApi(body: unknown): QuotedRates {
  const b = (body ?? {}) as Record<string, unknown>;
  if (b.result !== 'success') {
    const reason =
      typeof b['error-type'] === 'string' ? b['error-type'] : 'unknown';
    throw new Error(`ExchangeRate-API returned an error: ${reason}`);
  }
  if (!isCurrencyCode(b.base_code)) {
    throw new Error('ExchangeRate-API response has no base_code');
  }

  const raw = (b.conversion_rates ?? {}) as Record<string, unknown>;
  const rates: Record<string, number> = {};
  for (const [code, value] of Object.entries(raw)) {
    if (isCurrencyCode(code) && typeof value === 'number' && value > 0) {
      rates[code] = value;
    }
  }
  if (Object.keys(rates).length === 0) {
    throw new Error('ExchangeRate-API response has no usable rates');
  }

  const unix =
    typeof b.time_last_update_unix === 'number'
      ? b.time_last_update_unix
      : null;

  return {
    base: b.base_code,
    rates,
    publishedAt: unix ? new Date(unix * 1000) : null,
  };
}

/**
 * Rates from `from` into each of `to`, crossed through the rates' common
 * base: if one USD buys 1,600 NGN and 0.79 GBP, one NGN buys
 * 0.79 / 1,600 GBP.
 *
 * A currency with no rate is left out rather than given a guess, so the
 * storefront simply doesn't offer it.
 */
export function crossRates(
  baseRates: Record<string, number>,
  baseCode: string,
  from: string,
  to: string[],
): Record<string, number> {
  const per = (code: string) => (code === baseCode ? 1 : baseRates[code]);
  const fromRate = per(from);
  if (!fromRate) return {};

  const out: Record<string, number> = {};
  for (const code of to) {
    if (code === from) continue;
    const toRate = per(code);
    if (toRate) out[code] = toRate / fromRate;
  }
  return out;
}

/**
 * The only currencies shoppers can view prices in. Kept to ones Stripe can
 * charge for us, so the same list works once SalesCenta sells abroad on a
 * merchant's behalf and the shown price becomes the charged price.
 */
export const DISPLAY_CURRENCIES: readonly string[] = [
  'USD',
  'GBP',
  'EUR',
  'CAD',
];

/**
 * The currencies a store offers shoppers besides its own, from
 * `stores.supported_currencies`: upper-cased, de-duplicated, limited to
 * DISPLAY_CURRENCIES, and without the store's own currency. Empty means the
 * feature is off — the default for every store, since the column is null or
 * just the store currency. Codes saved before the list was narrowed (AUD,
 * KES...) are ignored here rather than migrated away.
 */
export function displayCurrencyCodes(
  storeCurrency: string | null | undefined,
  supported: readonly string[] | null | undefined,
): string[] {
  const own = (storeCurrency ?? '').toUpperCase();
  const codes = new Set<string>();
  for (const value of supported ?? []) {
    const code = String(value ?? '')
      .trim()
      .toUpperCase();
    if (DISPLAY_CURRENCIES.includes(code) && code !== own) codes.add(code);
  }
  return [...codes];
}

/**
 * Margin added to each currency's rate, so converted prices sit this far
 * above the plain official conversion. Decided 2026-10-05: a shopper who
 * picks one of these currencies will pay in it, with SalesCenta as the
 * seller (docs/sell-abroad/plan.md), and the margin covers Stripe's card
 * fee, converting the merchant's share to naira and the payout transfer,
 * while the merchant's 1% commission stays intact.
 *
 * Break-even, keeping that 1% (2026-10-05, assuming 1.5% lost converting to
 * naira and Stripe settling each currency without its 2% conversion fee):
 * GBP ~3.3% on standard UK cards, EUR ~4.4%, USD and CAD ~5.1%. Each margin
 * leaves a little room for premium and foreign cards. The same for every
 * store, so there is nothing for a merchant to configure.
 */
export const DISPLAY_RATE_MARGINS: Readonly<Record<string, number>> = {
  GBP: 0.04,
  EUR: 0.05,
  USD: 0.055,
  CAD: 0.055,
};

/**
 * The least a shown price sits above its converted amount, in the currency's
 * minor units, before it's rounded up to end in .99 (see priceEnding99 in
 * the checkout presentment helper). Decided 2026-10-05, after a €9.82 test
 * order on a US card lost money: the percentage margin can't cover Stripe's
 * fixed 20p per payment on small orders, so every item carries at least
 * this much. Roughly 20p plus room for the card fee on a small order.
 * The storefront keeps the same table (features/display-currency).
 */
export const DISPLAY_MIN_MARKUP_MINOR: Readonly<Record<string, number>> = {
  GBP: 30,
  EUR: 35,
  USD: 40,
  CAD: 55,
};

/** A rate into `code` with that currency's margin applied. */
export function withDisplayMargin(rate: number, code: string): number {
  return rate * (1 + (DISPLAY_RATE_MARGINS[code] ?? 0));
}
