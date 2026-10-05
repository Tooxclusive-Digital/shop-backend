import {
  crossRates,
  displayCurrencyCodes,
  parseExchangeRateApi,
  DISPLAY_CURRENCIES,
  DISPLAY_RATE_MARGINS,
  withDisplayMargin,
} from '../fx-rates';

describe('parseExchangeRateApi', () => {
  it('reads the base, the rates and when they were published', () => {
    const parsed = parseExchangeRateApi({
      result: 'success',
      base_code: 'USD',
      time_last_update_unix: 1_790_000_000,
      conversion_rates: { USD: 1, NGN: 1600, GBP: 0.79 },
    });

    expect(parsed.base).toBe('USD');
    expect(parsed.rates).toEqual({ USD: 1, NGN: 1600, GBP: 0.79 });
    expect(parsed.publishedAt?.getTime()).toBe(1_790_000_000 * 1000);
  });

  it('drops malformed codes and non-positive rates', () => {
    const parsed = parseExchangeRateApi({
      result: 'success',
      base_code: 'USD',
      conversion_rates: { USD: 1, NGN: 1600, gbp: 0.79, XXX: 0, EUR: 'x' },
    });
    expect(parsed.rates).toEqual({ USD: 1, NGN: 1600 });
  });

  it('throws on an error response instead of returning nothing', () => {
    expect(() =>
      parseExchangeRateApi({ result: 'error', 'error-type': 'invalid-key' }),
    ).toThrow('invalid-key');
  });

  it('throws when there are no usable rates', () => {
    expect(() =>
      parseExchangeRateApi({
        result: 'success',
        base_code: 'USD',
        conversion_rates: {},
      }),
    ).toThrow('no usable rates');
  });
});

describe('crossRates', () => {
  const usd = { NGN: 1600, GBP: 0.8, EUR: 0.9 };

  it('crosses through the base: NGN to GBP', () => {
    const rates = crossRates(usd, 'USD', 'NGN', ['GBP', 'EUR']);
    expect(rates.GBP).toBeCloseTo(0.8 / 1600, 12);
    expect(rates.EUR).toBeCloseTo(0.9 / 1600, 12);
  });

  it('handles the base itself on either side', () => {
    expect(crossRates(usd, 'USD', 'USD', ['NGN']).NGN).toBe(1600);
    expect(crossRates(usd, 'USD', 'NGN', ['USD']).USD).toBeCloseTo(
      1 / 1600,
      12,
    );
  });

  it('leaves out a currency with no rate rather than guessing', () => {
    expect(crossRates(usd, 'USD', 'NGN', ['GBP', 'JPY'])).toEqual({
      GBP: 0.8 / 1600,
    });
  });

  it('returns nothing when the store currency has no rate', () => {
    expect(crossRates(usd, 'USD', 'GHS', ['GBP'])).toEqual({});
  });
});

describe('displayCurrencyCodes', () => {
  it('is empty when the store has chosen none', () => {
    expect(displayCurrencyCodes('NGN', null)).toEqual([]);
    expect(displayCurrencyCodes('NGN', ['NGN'])).toEqual([]);
  });

  it('upper-cases, de-duplicates and drops the store currency', () => {
    expect(
      displayCurrencyCodes('NGN', ['gbp', 'GBP', 'ngn', ' usd ', 'pounds']),
    ).toEqual(['GBP', 'USD']);
  });

  it('offers only USD, GBP, EUR and CAD', () => {
    expect(
      displayCurrencyCodes('NGN', ['AUD', 'GBP', 'KES', 'ZAR', 'CAD', 'GHS']),
    ).toEqual(['GBP', 'CAD']);
  });
});

describe('withDisplayMargin', () => {
  it('adds each currency its own margin', () => {
    // ₦170,000 at the official NGN→GBP rate on 2026-10-05 is about £96.50;
    // with GBP's 4% it's about £100.36.
    const ngnToGbp = 0.7557 / 1331.2792;
    expect(170_000 * ngnToGbp).toBeCloseTo(96.5, 1);
    expect(170_000 * withDisplayMargin(ngnToGbp, 'GBP')).toBeCloseTo(100.36, 2);
  });

  it('covers every currency shoppers can pick', () => {
    expect(Object.keys(DISPLAY_RATE_MARGINS).sort()).toEqual(
      [...DISPLAY_CURRENCIES].sort(),
    );
  });

  it('adds nothing for a currency without a margin', () => {
    expect(withDisplayMargin(2, 'JPY')).toBe(2);
  });
});
