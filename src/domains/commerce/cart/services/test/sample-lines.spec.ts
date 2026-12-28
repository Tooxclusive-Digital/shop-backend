import { CartItemMutationService } from '../cart-item-mutation.service';
import { refuseSamples } from '../../../checkout/checkout.service';

const shop = { companyId: 'merchant', storeId: 'shop' };
const lender = { companyId: 'salescenta', storeId: 'demo' };

/** Only the lender has the product. */
function carts(selects: any[][]) {
  const assertAvailable = jest.fn();
  const updates: any[] = [];
  const inserted: any[] = [];
  const tx: any = {
    update: () => ({
      set: () => ({
        where: () => ({ returning: () => ({ execute: async () => [] }) }),
      }),
    }),
    insert: () => ({
      values: (v: any) => {
        inserted.push(v);
        return { returning: () => ({ execute: async () => [{ id: 'l' }] }) };
      },
    }),
    transaction: (work: any) => work(tx),
  };
  const db = {
    select: () => ({ from: () => ({ where: async () => selects.shift() }) }),
    update: () => ({
      set: (v: any) => {
        updates.push(v);
        return { where: () => ({ execute: async () => undefined }) };
      },
    }),
    query: {
      productVariants: {
        findFirst: async () => ({
          id: 'v1',
          productId: 'p1',
          regularPrice: '8500',
        }),
      },
      cartItems: { findFirst: async () => null },
    },
    transaction: (work: any) => work(tx),
  };
  const getOnlineLocationIds = jest.fn(async () => ['demo-location']);
  const service = new CartItemMutationService(
    db as any,
    { bumpCompanyVersion: jest.fn() } as any,
    {} as any,
    {
      getCartByIdOrThrow: async () => ({
        channel: 'online',
        originInventoryLocationId: null,
      }),
    } as any,
    { recalculateTotals: async () => 'totals' } as any,
    { assertAvailable, getOnlineLocationIds } as any,
    {} as any,
    {} as any,
  );
  return { service, assertAvailable, getOnlineLocationIds, inserted, updates };
}

const input = { slug: 'scalp-oil', variantId: 'v1', quantity: 1 } as any;
const product = { id: 'p1', name: 'Scalp oil', productType: 'simple' };

describe('samples in the basket', () => {
  it('adds a lent product, checked against the lending shop', async () => {
    const t = carts([[], [product]]);
    await t.service.addItem(
      shop.companyId,
      shop.storeId,
      'cart',
      input,
      undefined,
      undefined,
      lender,
    );
    expect(t.getOnlineLocationIds).toHaveBeenCalledWith('salescenta', 'demo');
    expect(t.assertAvailable).toHaveBeenCalledWith(
      'salescenta',
      'demo-location',
      'v1',
      1,
    );
    // The line is in the merchant's basket, which never ships from the demo.
    expect(t.inserted[0]).toMatchObject({
      companyId: 'merchant',
      productId: 'p1',
    });
    expect(t.updates).not.toContainEqual(
      expect.objectContaining({ originInventoryLocationId: 'demo-location' }),
    );
  });

  it('knows no other shop’s products when nothing is lent', async () => {
    const t = carts([[], [product]]);
    await expect(
      t.service.addItem(shop.companyId, shop.storeId, 'cart', input),
    ).rejects.toThrow('Product not found');
  });

  it('refuses samples at checkout, and only samples', () => {
    expect(() =>
      refuseSamples([
        { name: 'Scalp oil', isSample: true },
        { name: 'Own soap', isSample: false },
      ]),
    ).toThrow("Scalp oil can't be bought: it's a sample. Remove it");
    expect(() =>
      refuseSamples([{ name: 'Own soap', isSample: false }]),
    ).not.toThrow();
  });
});
