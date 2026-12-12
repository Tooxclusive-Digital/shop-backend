import {
  daysOfCover,
  planRebalance,
  shortOf,
  spareOf,
  windowDays,
  type CoverLine,
} from '../stock-planning';

const line = (p: Partial<CoverLine>): CoverLine => ({
  variantId: 'v1',
  locationId: 'shop',
  location: 'Shop',
  product: 'Lamp',
  variant: '',
  item: 'Lamp',
  sku: '',
  sellable: 0,
  incoming: 0,
  sold: 0,
  unitPrice: 100,
  unitCost: 60,
  ...p,
});

describe('stock planning', () => {
  it('counts whole days in a window', () => {
    const from = new Date('2026-11-12T00:00:00Z');
    expect(windowDays(from, new Date('2026-12-12T00:00:00Z'))).toBe(30);
    expect(windowDays(from, from)).toBe(1);
  });

  it('works out cover, shortfall and spare', () => {
    const shop = line({ sellable: 5, incoming: 5, sold: 30 });
    expect(daysOfCover(shop, 30)).toBe(10);
    expect(shortOf(shop)).toBe(20);
    expect(spareOf(shop)).toBe(0);

    const warehouse = line({ locationId: 'wh', sellable: 50, sold: 0 });
    expect(daysOfCover(warehouse, 30)).toBeNull();
    expect(shortOf(warehouse)).toBe(0);
    expect(spareOf(warehouse)).toBe(50);
  });

  it('treats stock held for orders below zero as none', () => {
    expect(shortOf(line({ sellable: -2, sold: 4 }))).toBe(4);
  });

  it('moves spare to the shortest location first, and buys the rest', () => {
    const { moves, toBuy } = planRebalance([
      line({ locationId: 'wh', sellable: 12, sold: 0 }),
      line({ locationId: 'a', sellable: 0, sold: 10 }),
      line({ locationId: 'b', sellable: 2, sold: 8 }),
    ]);
    expect(moves).toEqual([
      { variantId: 'v1', fromLocationId: 'wh', toLocationId: 'a', qty: 10 },
      { variantId: 'v1', fromLocationId: 'wh', toLocationId: 'b', qty: 2 },
    ]);
    expect(toBuy.get('v1|b')).toBe(4);
    expect(toBuy.has('v1|a')).toBe(false);
  });

  it('keeps each item to itself', () => {
    const { moves } = planRebalance([
      line({ variantId: 'v1', locationId: 'wh', sellable: 5 }),
      line({ variantId: 'v2', locationId: 'a', sold: 5 }),
    ]);
    expect(moves).toEqual([]);
  });
});
