import {
  catalogPriceMinor,
  lineName,
  linesSummary,
  linesTotal,
  titleFromLines,
} from '../deal-products.service';

describe('deal products', () => {
  it('copies the catalogue price in kobo, the sale price when there is one', () => {
    expect(
      catalogPriceMinor({ regularPrice: '250000.00', salePrice: null }),
    ).toBe(25_000_000);
    expect(
      catalogPriceMinor({ regularPrice: '20000.00', salePrice: '18000.50' }),
    ).toBe(1_800_050);
    // A zero sale price means no sale, as quotes treat it.
    expect(catalogPriceMinor({ regularPrice: '100.00', salePrice: '0' })).toBe(
      10_000,
    );
  });

  it('names a line after the product, adding the variant when it says something', () => {
    expect(lineName('Oak king bed', 'Queen')).toBe('Oak king bed — Queen');
    expect(lineName('Stool', 'Default Title')).toBe('Stool');
    expect(lineName('Stool', 'Stool')).toBe('Stool');
    expect(lineName(null, null)).toBe('Product');
  });

  it('totals, summarises and names a deal from its lines', () => {
    const lines = [
      { name: 'Oak king bed — Queen', quantity: 2, unitPriceMinor: 25_000_000 },
      { name: 'Delivery', quantity: 1, unitPriceMinor: 1_500_000 },
    ];
    expect(linesTotal(lines)).toBe(51_500_000);
    expect(linesSummary(lines)).toBe('2 × Oak king bed — Queen, 1 × Delivery');
    expect(titleFromLines(lines)).toBe('Oak king bed — Queen and 1 more');
    expect(titleFromLines([])).toBeNull();
    expect(linesSummary([])).toBe('nothing');
  });
});
