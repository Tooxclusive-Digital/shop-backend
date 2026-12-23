import { InventoryAvailabilityService } from 'src/domains/commerce/inventory/services/inventory-availability.service';
import { CartQueryService } from '../cart-query.service';

type Stock = [location: string, variant: string, available: number][];

/** A cart's lines, read with this stock at two online locations. */
const lines = async (items: any[], rows: Stock) => {
  // Every step of a query returns itself; only what it resolves to matters.
  const database = (result: (table: number) => unknown[]) => {
    let asked = 0;
    const query: any = {};
    for (const step of [
      'select',
      'selectDistinctOn',
      'from',
      'innerJoin',
      'leftJoin',
      'where',
      'orderBy',
      'as',
    ])
      query[step] = () => query;
    query.execute = async () => result(asked++);
    query.query = {
      carts: { findFirst: async () => ({ channel: 'online' }) },
    };
    return query;
  };

  const inventory = new InventoryAvailabilityService(database(() => []) as any);
  const stock = rows.map(([locationId, variantId, available]) => ({
    locationId,
    variantId,
    available,
    reserved: 0,
    safetyStock: 0,
  }));
  Object.assign(inventory, {
    db: database(() => stock),
    getOnlineLocationIds: async () => ['warehouse', 'lekki'],
    bundleComponentsByVariant: async (_: string, ids: string[]) =>
      new Map(ids.filter((id) => id === 'set').map((id) => [id, []])),
  });

  const carts = new CartQueryService(
    database(() => items) as any,
    {} as any,
    inventory,
  );
  return carts.getCartItems('co', 'shop', 'cart');
};

const set = (picks: [variant: string, quantity: number][], quantity = 1) => ({
  id: 'set-line',
  variantId: 'set',
  quantity,
  metadata: {
    bundleSelections: picks.map(([variantId, quantity]) => ({
      variantId,
      quantity,
    })),
  },
});

describe('how far a cart line can go up', () => {
  it('takes a bundle as far as its picks go', async () => {
    const [line] = await lines(
      [
        set([
          ['sheet', 1],
          ['pillow', 2],
        ]),
      ],
      [
        ['warehouse', 'sheet', 9],
        ['warehouse', 'pillow', 5],
        ['lekki', 'pillow', 3],
      ],
    );
    // 8 pillows between the two locations fill 4 sets of 2.
    expect(line).toMatchObject({ maxQty: 4, sellableQty: 4 });
  });

  it('adds up picks of the same variant', async () => {
    const [line] = await lines(
      [
        set([
          ['pillow', 1],
          ['pillow', 1],
        ]),
      ],
      [['warehouse', 'pillow', 5]],
    );
    expect(line.maxQty).toBe(2);
  });

  it('keeps what is in the cart when the picks have sold out', async () => {
    const [line] = await lines([set([['sheet', 1]], 2)], []);
    expect(line).toMatchObject({
      maxQty: 2,
      sellableQty: 0,
      stockStatus: 'instock',
    });
  });

  it('counts an ordinary line beside a bundle by its own stock', async () => {
    const [bundle, candle] = await lines(
      [
        set([['sheet', 1]]),
        { id: 'line-2', variantId: 'candle', quantity: 1, metadata: null },
      ],
      [
        ['warehouse', 'sheet', 3],
        ['lekki', 'candle', 7],
      ],
    );
    expect([bundle.maxQty, candle.maxQty]).toEqual([3, 7]);
  });
});
