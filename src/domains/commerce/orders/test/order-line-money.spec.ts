import { lineUnitMinor } from '../order-line-money';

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
