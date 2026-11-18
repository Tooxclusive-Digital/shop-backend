import { PgDialect } from 'drizzle-orm/pg-core';
import {
  mostFromOneLocation,
  productAddedUpSellable,
  productBestShopSellable,
  StockByLocation,
} from '../best-shop-stock';

const stock = (rows: Record<string, Record<string, number>>): StockByLocation =>
  new Map(
    Object.entries(rows).map(([location, variants]) => [
      location,
      new Map(Object.entries(variants)),
    ]),
  );

describe('mostFromOneLocation', () => {
  it("is the best shop's stock, not the shops added up", () => {
    // LSA Home's Pewter throw: 4 at the warehouse, 1 in Lekki. One order
    // ships from one shop, so 4, not 5.
    const at = stock({ warehouse: { pewter: 4 }, lekki: { pewter: 1 } });
    expect(
      mostFromOneLocation([{ variantId: 'pewter', quantity: 1 }], at, [
        'warehouse',
        'lekki',
      ]),
    ).toBe(4);
  });

  it('only counts the locations given', () => {
    const at = stock({ warehouse: { pewter: 4 }, abuja: { pewter: 9 } });
    expect(
      mostFromOneLocation([{ variantId: 'pewter', quantity: 1 }], at, [
        'warehouse',
      ]),
    ).toBe(4);
  });

  it('makes a bundle up from one location', () => {
    const parts = [
      { variantId: 'throw', quantity: 1 },
      { variantId: 'cushion', quantity: 2 },
    ];
    // Throws in one shop and cushions in the other make no bundle.
    expect(
      mostFromOneLocation(
        parts,
        stock({ warehouse: { throw: 5 }, lekki: { cushion: 10 } }),
        ['warehouse', 'lekki'],
      ),
    ).toBe(0);
    // 3 throws and 5 cushions at the warehouse make 2 (2 cushions each).
    expect(
      mostFromOneLocation(
        parts,
        stock({
          warehouse: { throw: 3, cushion: 5 },
          lekki: { throw: 1, cushion: 2 },
        }),
        ['warehouse', 'lekki'],
      ),
    ).toBe(2);
  });

  it('reads oversold stock as none, and nothing to make as 0', () => {
    const at = stock({ warehouse: { pewter: -2 } });
    expect(
      mostFromOneLocation([{ variantId: 'pewter', quantity: 1 }], at, [
        'warehouse',
      ]),
    ).toBe(0);
    expect(mostFromOneLocation([], at, ['warehouse'])).toBe(0);
    expect(
      mostFromOneLocation([{ variantId: 'pewter', quantity: 1 }], at, []),
    ).toBe(0);
  });
});

describe('productBestShopSellable', () => {
  const render = (fragment: Parameters<PgDialect['sqlToQuery']>[0]) =>
    new PgDialect().sqlToQuery(fragment);

  it('reads each variant of the outer row, by its full name', () => {
    // A bare "id" in the subquery would be inventory_items' own id (drizzle
    // drops the table name in a single-table select), and every listing
    // card read 0.
    const { sql, params } = render(productBestShopSellable(['lekki', 'ikeja']));
    expect(sql).toContain('ii.product_variant_id = "product_variants"."id"');
    expect(sql).toContain('ii.company_id = "product_variants"."company_id"');
    expect(sql).toContain('SELECT MAX(GREATEST(');
    expect(sql).toContain('ii.location_id IN ($1, $2)');
    expect(params).toEqual(['lekki', 'ikeja']);
  });

  it("adds the shops up for the admin's own count", () => {
    const { sql } = render(productAddedUpSellable([]));
    expect(sql).toContain('SELECT SUM(GREATEST(');
    expect(sql).not.toContain('location_id IN');
  });
});
