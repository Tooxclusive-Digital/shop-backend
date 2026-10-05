import {
  convertDown,
  convertUp,
  quoteCheckout,
} from '../helpers/presentment.helper';

// NGN→GBP on 2026-10-05 with GBP's 4% margin.
const NGN_TO_GBP = (0.7557 / 1331.2792) * 1.04;

describe('quoteCheckout', () => {
  it('charges the converted total, rounded up to the penny', () => {
    const quote = quoteCheckout(
      {
        subtotal: '170000.00',
        shippingTotal: '0',
        discountTotal: '0',
        taxTotal: '0',
        total: '170000.00',
      },
      'NGN',
      'GBP',
      NGN_TO_GBP,
    );
    // ₦170,000 × rate = £100.3604…, so £100.37.
    expect(quote.totalMinor).toBe(10037);
    expect(quote.storeTotalMinor).toBe(17_000_000);
    expect(quote.currency).toBe('GBP');
  });

  it('converts the total itself, not the sum of the parts', () => {
    // Tax-inclusive: the ₦1,000 tax is already inside the subtotal.
    const quote = quoteCheckout(
      {
        subtotal: '10000',
        shippingTotal: '2000',
        discountTotal: '0',
        taxTotal: '1000',
        total: '12000',
      },
      'NGN',
      'USD',
      0.001,
    );
    expect(quote.totalMinor).toBe(1200);
    expect(quote.subtotalMinor + quote.shippingMinor + quote.taxMinor).toBe(
      1300,
    );
  });

  it('refuses a missing or zero rate', () => {
    const totals = {
      subtotal: 1,
      shippingTotal: 0,
      discountTotal: 0,
      taxTotal: 0,
      total: 1,
    };
    expect(() => quoteCheckout(totals, 'NGN', 'GBP', 0)).toThrow();
    expect(() => quoteCheckout(totals, 'NGN', 'GBP', NaN)).toThrow();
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
