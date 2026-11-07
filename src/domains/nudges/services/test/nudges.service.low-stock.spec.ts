import { NudgesService } from '../nudges.service';

/**
 * The top-seller alert is judged on the whole store: every variant has a
 * row at every location now, so the default warehouse being at 0 says
 * nothing about whether a best seller is short.
 */
const STORE = { id: 'store-1', companyId: 'company-1', currency: 'NGN' };

function detect(opts: {
  topSellers: Array<{ variantId: string | null; revenueMinor?: number }>;
  low: Array<Record<string, unknown>>;
}) {
  const getLowStockAcrossStore = jest.fn().mockResolvedValue(opts.low);
  const service = Object.assign(Object.create(NudgesService.prototype), {
    extendedAnalytics: {
      abcClassification: jest.fn().mockResolvedValue(opts.topSellers),
    },
    inventoryStock: { getLowStockAcrossStore },
  });

  const result = (
    service as unknown as {
      detectLowStockTopSeller: (
        store: typeof STORE,
        periodKey: string,
      ) => Promise<any>;
    }
  ).detectLowStockTopSeller(STORE, '2026-11');

  return { result, getLowStockAcrossStore };
}

describe('NudgesService low stock on a top seller', () => {
  const towel = {
    productId: 'product-1',
    variantId: 'variant-1',
    productName: 'Towel Set',
    variantTitle: 'Black',
    inStock: 0,
  };

  it('checks the top sellers against the whole store, best seller first', async () => {
    const { result, getLowStockAcrossStore } = detect({
      topSellers: [
        { variantId: 'variant-2', revenueMinor: 900000 },
        { variantId: null },
        { variantId: 'variant-1', revenueMinor: 500000 },
      ],
      low: [],
    });

    await result;

    expect(getLowStockAcrossStore).toHaveBeenCalledWith(
      'company-1',
      'store-1',
      ['variant-2', 'variant-1'],
    );
  });

  it('stays quiet when no top seller is short', async () => {
    const { result } = detect({
      topSellers: [{ variantId: 'variant-1' }],
      low: [],
    });

    expect(await result).toBeNull();
  });

  it('names the top seller that is short', async () => {
    const { result } = detect({
      topSellers: [{ variantId: 'variant-1', revenueMinor: 500000 }],
      low: [towel],
    });

    const nudge = await result;

    expect(nudge).toMatchObject({
      type: 'low_stock_top_seller',
      title: 'Low stock on a top seller: Towel Set (Black)',
      data: { products: [towel] },
    });
  });
});
