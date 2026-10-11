import {
  convertDown,
  convertUp,
  priceEnding99,
  presentedPrice,
  quoteCheckout,
} from '../helpers/presentment.helper';

// NGN→GBP on 2026-10-05 with GBP's 4% margin.
const NGN_TO_GBP = (0.7557 / 1331.2792) * 1.04;
// Puts ₦14,000 at €9.82: the test order that lost money on a US card.
const NGN_TO_EUR = 0.000701;

const totals = (t: Partial<Record<string, number | string>>) => ({
  subtotal: t.subtotal ?? 0,
  shippingTotal: t.shippingTotal ?? 0,
  discountTotal: t.discountTotal ?? 0,
  taxTotal: t.taxTotal ?? 0,
  total: t.total ?? 0,
});

describe('priceEnding99', () => {
  it('rounds up to the next .99 at least the markup above', () => {
    expect(priceEnding99(982, 35)).toBe(1099); // €9.99 would add only 17c
    expect(priceEnding99(1050, 35)).toBe(1099);
    expect(priceEnding99(1070, 35)).toBe(1199);
    expect(priceEnding99(964, 35)).toBe(999); // exactly the markup
    expect(priceEnding99(34512, 35)).toBe(34599);
  });

  it('gives small amounts a .99 price and leaves nothing as nothing', () => {
    expect(priceEnding99(69, 35)).toBe(199);
    expect(priceEnding99(50)).toBe(99);
    expect(priceEnding99(200)).toBe(299);
    expect(priceEnding99(0, 35)).toBe(0);
  });
});

describe('presentedPrice', () => {
  it("applies the currency's minimum markup", () => {
    expect(presentedPrice(14000, 'EUR', NGN_TO_EUR)).toBe(1099);
    // ₦170,000 × rate = £100.3604…, +30p, so £100.99.
    expect(presentedPrice('170000.00', 'GBP', NGN_TO_GBP)).toBe(10099);
  });
});

describe('quoteCheckout', () => {
  it('charges what the product showed: €9.82 becomes €10.99', () => {
    const quote = quoteCheckout(
      totals({ subtotal: '14000.00', total: '14000.00' }),
      [{ unitPrice: '14000.00', quantity: 1 }],
      'NGN',
      'EUR',
      NGN_TO_EUR,
    );
    expect(quote.subtotalMinor).toBe(1099);
    expect(quote.totalMinor).toBe(1099);
    expect(quote.storeTotalMinor).toBe(1_400_000);
    expect(quote.currency).toBe('EUR');
  });

  it("adds up each line's shown price, and shipping ends in .99", () => {
    const quote = quoteCheckout(
      totals({ subtotal: 33000, shippingTotal: 3000, total: 36000 }),
      [
        { unitPrice: '14000.00', quantity: 2 }, // €10.99 each
        { unitPrice: '5000.00', quantity: 1 }, // €3.51 → €3.99
      ],
      'NGN',
      'EUR',
      NGN_TO_EUR,
    );
    expect(quote.subtotalMinor).toBe(1099 * 2 + 399);
    expect(quote.shippingMinor).toBe(299); // €2.11 → €2.99
    expect(quote.totalMinor).toBe(1099 * 2 + 399 + 299);
  });

  it('takes a discount off, rounded down', () => {
    const quote = quoteCheckout(
      totals({ subtotal: 10000, discountTotal: 1000, total: 9000 }),
      [{ unitPrice: 10000, quantity: 1 }],
      'NGN',
      'USD',
      0.001,
    );
    expect(quote.subtotalMinor).toBe(1099); // $10.00 + 40c → $10.99
    expect(quote.discountMinor).toBe(100);
    expect(quote.totalMinor).toBe(999);
  });

  it("doesn't add tax that's inside the prices", () => {
    const quote = quoteCheckout(
      totals({
        subtotal: 10000,
        shippingTotal: 2000,
        taxTotal: 1000,
        total: 12000,
      }),
      [{ unitPrice: 10000, quantity: 1 }],
      'NGN',
      'USD',
      0.001,
    );
    expect(quote.taxMinor).toBe(100); // shown, not added
    expect(quote.totalMinor).toBe(1099 + 299);
  });

  it('adds tax charged on top of the prices', () => {
    const quote = quoteCheckout(
      totals({
        subtotal: 10000,
        shippingTotal: 2000,
        taxTotal: 1000,
        total: 13000,
      }),
      [{ unitPrice: 10000, quantity: 1 }],
      'NGN',
      'USD',
      0.001,
    );
    expect(quote.totalMinor).toBe(1099 + 299 + 100);
  });

  it("prices the subtotal as one item when the lines don't add up to it", () => {
    const quote = quoteCheckout(
      totals({ subtotal: 20000, total: 20000 }),
      [{ unitPrice: 14000, quantity: 1 }],
      'NGN',
      'EUR',
      NGN_TO_EUR,
    );
    expect(quote.subtotalMinor).toBe(1499); // €14.02 + 35c → €14.99
  });

  it('refuses a missing or zero rate', () => {
    const t = totals({ subtotal: 1, total: 1 });
    const lines = [{ unitPrice: 1, quantity: 1 }];
    expect(() => quoteCheckout(t, lines, 'NGN', 'GBP', 0)).toThrow();
    expect(() => quoteCheckout(t, lines, 'NGN', 'GBP', NaN)).toThrow();
  });
});

describe('convertUp / convertDown', () => {
  it("doesn't round an exact amount up a penny on float noise", () => {
    expect(convertUp(100, 0.5)).toBe(5000);
    expect(convertUp('0.1', 3)).toBe(30);
  });

  it('rounds charges up and discounts down', () => {
    expect(convertUp(2500, NGN_TO_GBP)).toBe(148);
    expect(convertDown(2500, NGN_TO_GBP)).toBe(147);
  });

  it('treats nothing and negatives as zero', () => {
    expect(convertUp(null, 2)).toBe(0);
    expect(convertUp(-5, 2)).toBe(0);
    expect(convertDown('0', 2)).toBe(0);
  });
});
