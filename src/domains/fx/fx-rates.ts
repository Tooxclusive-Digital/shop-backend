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
 * The currencies a store offers shoppers besides its own, from
 * `stores.supported_currencies`: upper-cased, de-duplicated, and without
 * the store's own currency. Empty means the feature is off — the default
 * for every store, since the column is null or just the store currency.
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
    if (isCurrencyCode(code) && code !== own) codes.add(code);
  }
  return [...codes];
}
