import {
  DIMENSION_UNITS,
  isDimensionUnit,
  productDimensionUnit,
} from '../dimension-units';

const variant = (
  dimensionUnit: string,
  sized: boolean,
  updatedAt = new Date('2026-11-19T10:00:00Z'),
) => ({
  dimensionUnit,
  length: sized ? '190.00' : null,
  width: sized ? '183.00' : null,
  height: null,
  updatedAt,
});

describe('dimension units', () => {
  it('offers cm, m, in and ft, and nothing else', () => {
    expect(DIMENSION_UNITS).toEqual(['cm', 'm', 'in', 'ft']);
    expect(isDimensionUnit('in')).toBe(true);
    expect(isDimensionUnit('yards')).toBe(false);
    expect(isDimensionUnit(null)).toBe(false);
  });

  it("starts a product's first variant in cm", () => {
    expect(productDimensionUnit([])).toBe('cm');
  });

  it('follows the unit of the variants that have sizes', () => {
    expect(
      productDimensionUnit([variant('cm', false), variant('in', true)]),
    ).toBe('in');
  });

  it('takes the latest edited when sized variants differ', () => {
    expect(
      productDimensionUnit([
        variant('cm', true, new Date('2026-11-01T10:00:00Z')),
        variant('ft', true, new Date('2026-11-19T10:00:00Z')),
      ]),
    ).toBe('ft');
  });

  it('falls back to cm for a unit it does not know', () => {
    expect(productDimensionUnit([variant('yards', true)])).toBe('cm');
  });
});
