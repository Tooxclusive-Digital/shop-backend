import { PgDialect } from 'drizzle-orm/pg-core';
import {
  mostAcrossLocations,
  productAddedUpSellable,
  productOnlineSellable,
  StockByLocation,
} from '../online-stock';

const stock = (rows: Record<string, Record<string, number>>): StockByLocation =>
  new Map(
    Object.entries(rows).map(([location, variants]) => [
      location,
      new Map(Object.entries(variants)),
    ]),
  );

describe('mostAcrossLocations', () => {
  it('adds the online locations up: the merchant gathers an order', () => {
    // 4 at the warehouse and 1 in Lekki sells 5; the Lekki one is moved
    // to wherever the order ships from.
    const at = stock({ warehouse: { pewter: 4 }, lekki: { pewter: 1 } });
    expect(
      mostAcrossLocations([{ variantId: 'pewter', quantity: 1 }], at, [
        'warehouse',
        'lekki',
      ]),
    ).toBe(5);
  });

  it('only counts the locations given', () => {
    const at = stock({ warehouse: { pewter: 4 }, abuja: { pewter: 9 } });
    expect(
      mostAcrossLocations([{ variantId: 'pewter', quantity: 1 }], at, [
        'warehouse',
      ]),
    ).toBe(4);
  });

  it('makes a bundle up from the locations together', () => {
    const parts = [
      { variantId: 'throw', quantity: 1 },
      { variantId: 'cushion', quantity: 2 },
    ];
    // Throws in one shop and cushions in the other make bundles now.
    expect(
      mostAcrossLocations(
        parts,
        stock({ warehouse: { throw: 5 }, lekki: { cushion: 10 } }),
        ['warehouse', 'lekki'],
      ),
    ).toBe(5);
    // 4 throws and 7 cushions between them make 3 (2 cushions each).
    expect(
      mostAcrossLocations(
        parts,
        stock({
          warehouse: { throw: 3, cushion: 5 },
          lekki: { throw: 1, cushion: 2 },
        }),
        ['warehouse', 'lekki'],
      ),
    ).toBe(3);
  });

  it('reads oversold stock as none, and nothing to make as 0', () => {
    const at = stock({ warehouse: { pewter: -2 }, lekki: { pewter: 3 } });
    expect(
      mostAcrossLocations([{ variantId: 'pewter', quantity: 1 }], at, [
        'warehouse',
        'lekki',
      ]),
    ).toBe(3);
    expect(mostAcrossLocations([], at, ['warehouse'])).toBe(0);
    expect(
      mostAcrossLocations([{ variantId: 'pewter', quantity: 1 }], at, []),
    ).toBe(0);
  });
});

describe('productOnlineSellable', () => {
  const render = (fragment: Parameters<PgDialect['sqlToQuery']>[0]) =>
    new PgDialect().sqlToQuery(fragment);

  it('reads each variant of the outer row, by its full name', () => {
    // A bare "id" in the subquery would be inventory_items' own id (drizzle
    // drops the table name in a single-table select), and every listing
    // card read 0.
    const { sql, params } = render(productOnlineSellable(['lekki', 'ikeja']));
    expect(sql).toContain('ii.product_variant_id = "product_variants"."id"');
    expect(sql).toContain('ii.company_id = "product_variants"."company_id"');
    expect(sql).toContain('SELECT SUM(GREATEST(');
    expect(sql).toContain('ii.location_id IN ($1, $2)');
    expect(params).toEqual(['lekki', 'ikeja']);
  });

  it("adds every location up for the admin's own count", () => {
    const { sql } = render(productAddedUpSellable([]));
    expect(sql).toContain('SELECT SUM(GREATEST(');
    expect(sql).not.toContain('location_id IN');
  });
});
