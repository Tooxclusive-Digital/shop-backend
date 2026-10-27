import { BundleAvailabilityService } from '../bundle-availability.service';

/**
 * Listings price and stock a product from its own variants, and a
 * bundle's own variant is a placeholder — so every bundle card showed
 * ₦0.00 and sold out. These pin how a bundle's listing price and stock
 * come from the items inside it instead.
 *
 * The query builder is stubbed: each select() resolves to the next
 * queued result, in the order the service issues them.
 */
describe('BundleAvailabilityService.getListingSummaries', () => {
  const make = (
    results: unknown[][],
    overrides: Record<string, unknown> = {},
  ) => {
    const queue = [...results];
    const select = jest.fn(() => {
      const rows = queue.shift() ?? [];
      const chain: Record<string, unknown> = {};
      for (const m of ['from', 'where', 'groupBy', 'orderBy', 'innerJoin']) {
        chain[m] = () => chain;
      }
      chain.execute = async () => rows;
      return chain;
    });

    const svc = Object.create(
      BundleAvailabilityService.prototype,
    ) as BundleAvailabilityService;
    Object.assign(svc, {
      db: { select },
      inventoryAvailability: {
        getOnlineLocationIds: jest.fn().mockResolvedValue(['loc-online']),
      },
      ...overrides,
    });
    return { svc, select };
  };

  it('looks no further when nothing in the listing is a bundle', async () => {
    const { svc, select } = make([[]]);

    const summaries = await svc.getListingSummaries('co', ['p1', 'p2']);

    expect(summaries.size).toBe(0);
    expect(select).toHaveBeenCalledTimes(1);
  });

  it('prices a bundle from its items and counts the whole bundles their stock covers', async () => {
    const { svc } = make([
      // bundles among the ids
      [{ id: 'bundle', storeId: 'store' }],
      // its items: one of A, two of B
      [
        { bundleProductId: 'bundle', componentProductId: 'A', quantity: 1 },
        { bundleProductId: 'bundle', componentProductId: 'B', quantity: 2 },
      ],
      // 10% off as a bundle
      [{ bundleProductId: 'bundle', discountPercent: '10' }],
      // the items' variants
      [
        { id: 'a1', productId: 'A', regularPrice: '10000', salePrice: null },
        { id: 'a2', productId: 'A', regularPrice: '14000', salePrice: null },
        { id: 'b1', productId: 'B', regularPrice: '5000', salePrice: '4000' },
      ],
      // sellable stock at the online location
      [
        { variantId: 'a1', stock: 3 },
        { variantId: 'a2', stock: 0 },
        { variantId: 'b1', stock: 5 },
      ],
    ]);

    const summaries = await svc.getListingSummaries('co', ['bundle', 'other']);

    // A: ₦10,000–₦14,000 ×1; B: ₦4,000 (on sale) ×2 = ₦8,000.
    expect(summaries.get('bundle')).toEqual({
      price: {
        regularMin: 18000,
        regularMax: 22000,
        min: 16200,
        max: 19800,
        discountPercent: 10,
      },
      // A covers 3 bundles, B only floor(5 / 2) = 2.
      stock: 2,
    });
    expect(summaries.has('other')).toBe(false);
  });

  it('adds up bundles across an item’s variants, since each bundle takes one variant', async () => {
    const { svc } = make([
      [{ id: 'bundle', storeId: 'store' }],
      [{ bundleProductId: 'bundle', componentProductId: 'A', quantity: 2 }],
      [],
      [
        { id: 's', productId: 'A', regularPrice: '1000', salePrice: null },
        { id: 'm', productId: 'A', regularPrice: '1000', salePrice: null },
      ],
      [
        { variantId: 's', stock: 3 },
        { variantId: 'm', stock: 2 },
      ],
    ]);

    const summaries = await svc.getListingSummaries('co', ['bundle']);

    // One pair from S (3 → 1), one from M (2 → 1).
    expect(summaries.get('bundle')?.stock).toBe(2);
  });

  it('is out of stock when an item has nothing to sell', async () => {
    const { svc } = make([
      [{ id: 'bundle', storeId: 'store' }],
      [
        { bundleProductId: 'bundle', componentProductId: 'A', quantity: 1 },
        { bundleProductId: 'bundle', componentProductId: 'gone', quantity: 1 },
      ],
      [],
      [{ id: 'a1', productId: 'A', regularPrice: '1000', salePrice: null }],
      [{ variantId: 'a1', stock: 9 }],
    ]);

    const summaries = await svc.getListingSummaries('co', ['bundle']);

    expect(summaries.get('bundle')?.stock).toBe(0);
  });

  it('keeps a fixed bundle’s own price and only works out its stock', async () => {
    const getAvailability = jest.fn().mockResolvedValue({ fixed: 4 });
    const { svc } = make([[{ id: 'fixed', storeId: 'store' }], [], []], {
      getAvailability,
    });

    const summaries = await svc.getListingSummaries('co', ['fixed']);

    expect(getAvailability).toHaveBeenCalledWith('co', ['fixed']);
    expect(summaries.get('fixed')).toEqual({ price: null, stock: 4 });
  });
});
