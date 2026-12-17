import { lineTotalMinorOf, lineUnitMinor } from '../order-line-money';

describe('lineUnitMinor', () => {
  it('uses the kobo price when the line has one', () => {
    expect(lineUnitMinor({ unitPriceMinor: 6500000, unitPrice: 65000 })).toBe(
      6500000,
    );
  });

  it('falls back to the naira price when the kobo price is 0 or missing', () => {
    expect(lineUnitMinor({ unitPriceMinor: 0, unitPrice: '65000.00' })).toBe(
      6500000,
    );
    expect(lineUnitMinor({ unitPriceMinor: null, unitPrice: 8500.5 })).toBe(
      850050,
    );
  });

  it('is 0 for a free line', () => {
    expect(lineUnitMinor({ unitPriceMinor: 0, unitPrice: '0.00' })).toBe(0);
    expect(lineUnitMinor({})).toBe(0);
  });
});

describe('lineTotalMinorOf', () => {
  it('uses the kobo total when the line has one', () => {
    expect(
      lineTotalMinorOf({ lineTotalMinor: 13000000, lineTotal: '130000.00' }),
    ).toBe(13000000);
  });

  it('falls back to the naira total when the kobo total is 0 or missing', () => {
    expect(
      lineTotalMinorOf({ lineTotalMinor: 0, lineTotal: '130000.00' }),
    ).toBe(13000000);
    expect(lineTotalMinorOf({ lineTotalMinor: null, lineTotal: 99.99 })).toBe(
      9999,
    );
    expect(lineTotalMinorOf({})).toBe(0);
  });
});
