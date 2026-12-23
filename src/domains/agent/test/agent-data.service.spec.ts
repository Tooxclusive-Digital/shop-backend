// The cart and customer services reach nanoid (ESM).
jest.mock('nanoid', () => ({ nanoid: () => 'testref1' }));

/// <reference types="jest" />
import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  AgentDataService,
  type AgentDataScope,
} from '../services/agent-data.service';

const SHOP = 'https://ivorylane.example';

const sneakers = (over: Record<string, unknown> = {}) => ({
  id: 'p1',
  storeId: 's1',
  name: 'Black Sneakers',
  slug: 'black-sneakers',
  productType: 'variable',
  description: '<p>Soft leather sneakers.</p>',
  images: [],
  productCategories: [],
  options: [
    { name: 'Size', position: 0, values: [{ value: '42' }, { value: '43' }] },
  ],
  variants: [
    {
      id: 'v42',
      isActive: true,
      regularPrice: '45000.00',
      salePrice: null,
      option1: '42',
      stock: 3,
    },
    {
      id: 'v43',
      isActive: true,
      regularPrice: '45000.00',
      salePrice: null,
      option1: '43',
      stock: 0,
    },
  ],
  ...over,
});

const listRow = {
  id: 'p1',
  name: 'Black Sneakers',
  slug: 'black-sneakers',
  minPrice: 45000,
  maxPrice: 45000,
  minSalePrice: 40000,
  stock: 3,
  categories: [],
  attributes: [{ name: 'Size', options: ['42', '43'] }],
  variations: [],
};

function setup(
  opts: {
    product?: Record<string, unknown> | null;
    storeUrl?: string | null;
    selects?: unknown[];
  } = {},
) {
  const selects = [...(opts.selects ?? [])];
  const db = {
    select: jest.fn(() => {
      const q: any = {};
      for (const m of [
        'from',
        'leftJoin',
        'innerJoin',
        'where',
        'limit',
        'groupBy',
        'having',
      ]) {
        q[m] = jest.fn(() => q);
      }
      const result = selects.shift() ?? [];
      q.then = (ok: any, fail: any) => Promise.resolve(result).then(ok, fail);
      return q;
    }),
  };
  const products = {
    listProducts: jest.fn(async () => [listRow]),
    getStoreCurrency: jest.fn(async () => 'NGN'),
    getProductWithRelationsBySlug: jest.fn(
      async (_company: string, storeId: string) => {
        const found: any =
          opts.product === undefined ? sneakers() : opts.product;
        if (found?.storeId !== storeId) throw new NotFoundException();
        return found;
      },
    ),
    listCollectionProductsByCategorySlug: jest.fn(async () => ({
      products: [{ slug: 'black-sneakers' }],
    })),
  };
  const bundles = {
    withBundleListingPrices: jest.fn(
      async (_c: string, list: unknown[]) => list,
    ),
  };
  const stores = {
    getPrimaryStoreUrl: jest.fn(async () => ({
      url: opts.storeUrl === undefined ? `${SHOP}/` : opts.storeUrl,
    })),
    getStoreById: jest.fn(async () => ({
      name: 'Ivory Lane',
      storeEmail: 'hello@ivorylane.example',
    })),
  };
  const customers = {
    listCustomerOrders: jest.fn(async () => ({
      items: [
        {
          id: 'o1',
          orderNumber: '1042',
          status: 'fulfilled',
          createdAt: new Date('2026-11-10T09:00:00Z'),
          currency: 'NGN',
          totalMinor: '45000.00',
          items: [{ quantity: 1, name: 'Black Sneakers - 42' }],
        },
      ],
      total: 1,
    })),
  };
  const chatCart = {
    lines: jest.fn(async () => []),
    apply: jest.fn(async (_scope: unknown, changes: any[]) =>
      changes.map(({ productId, variantId, name, quantity, unitPrice }) => ({
        productId,
        variantId,
        name,
        quantity,
        unitPrice,
      })),
    ),
    link: jest.fn(
      async (_scope: unknown, base: string) => `${base}/cart/recover?token=t`,
    ),
  };
  const service = new AgentDataService(
    db as any,
    products as any,
    bundles as any,
    {} as any,
    {} as any,
    { listStorefront: jest.fn(async () => []) } as any,
    stores as any,
    {} as any,
    {} as any,
    customers as any,
    chatCart as any,
    {} as any,
    {} as any, // booking services
    {} as any, // service categories
    {} as any, // service add-ons
    {} as any, // availability slots
    {} as any, // booking profile
  );
  return { service, db, products, customers, chatCart };
}

const guest: AgentDataScope = {
  companyId: 'c1',
  storeId: 's1',
  conversationId: 'conv1',
  customerId: null,
  mode: 'try',
};
const live: AgentDataScope = { ...guest, customerId: 'cust1', mode: 'live' };

describe('AgentDataService', () => {
  it("gives the shop's currency and website, and whether it's a Try chat", async () => {
    const { service } = setup();
    expect(await service.run('shop', {}, guest)).toEqual({
      currency: 'NGN',
      website: SHOP,
      mode: 'try',
    });
  });

  it('searches the storefront once per term, as the website lists products', async () => {
    const { service, products } = setup();
    const result = (await service.run(
      'products.search',
      { terms: ['black sneakers', 'sneaker'], limit: 5 },
      guest,
    )) as any;
    expect(products.listProducts).toHaveBeenCalledTimes(2);
    expect(products.listProducts).toHaveBeenCalledWith('c1', 's1', {
      search: 'black sneakers',
      limit: 5,
      offset: 0,
      channel: 'storefront',
    });
    expect(result.results).toHaveLength(2);
    expect(result.results[0][0]).toMatchObject({
      id: 'p1',
      name: 'Black Sneakers',
      slug: 'black-sneakers',
      price: '40000',
      on_sale: true,
    });
  });

  it('lists the whole shop for no terms', async () => {
    const { service, products } = setup();
    await service.run('products.search', { terms: [] }, guest);
    expect(products.listProducts).toHaveBeenCalledWith(
      'c1',
      's1',
      expect.objectContaining({ search: '' }),
    );
  });

  it("gives each product's page, its options' stock for one order, and nothing for another shop's", async () => {
    const { service } = setup();
    const result = (await service.run(
      'products.details',
      { slugs: ['black-sneakers'] },
      guest,
    )) as any;
    const [detail] = result.details;
    expect(detail).toMatchObject({ id: 'p1', type: 'variable' });
    expect(detail.variations.map((v: any) => v.id)).toEqual(['v42', 'v43']);
    expect(detail.variations[0]).toHaveProperty('stock_quantity');

    const other = setup({ product: sneakers({ storeId: 's2' }) });
    expect(
      await other.service.run('products.details', { slugs: ['x'] }, guest),
    ).toEqual({ details: [null] });
  });

  it("says a guest isn't signed in, and gives a signed-in customer's orders as data", async () => {
    const { service } = setup();
    expect(await service.run('orders.mine', {}, guest)).toEqual({
      signedIn: false,
    });
    const mine = (await service.run('orders.mine', {}, live)) as any;
    expect(mine.orders[0]).toEqual({
      number: '1042',
      status: 'fulfilled',
      createdAt: '2026-11-10T09:00:00.000Z',
      total: '45000.00',
      currency: 'NGN',
      items: [{ quantity: 1, name: 'Black Sneakers - 42' }],
    });
  });

  it('finds an order only when the phone on it matches', async () => {
    const order = {
      id: 'o1',
      orderNumber: 'ORD-000015',
      status: 'paid',
      total: '45000.00',
      currency: 'NGN',
      createdAt: new Date('2026-11-10T09:00:00Z'),
      shippingAddress: { phone: '+234 803 123 4567' },
      billingAddress: null,
      customerPhone: null,
    };
    const wrong = setup({ selects: [[order]] });
    expect(
      await wrong.service.run(
        'orders.lookup',
        { orderNumber: '15', phone: '08099999999' },
        guest,
      ),
    ).toEqual({ found: false });

    const right = setup({
      selects: [[order], [{ name: 'Black Sneakers - 42', quantity: 1 }]],
    });
    expect(
      await right.service.run(
        'orders.lookup',
        { orderNumber: '15', phone: '08031234567' },
        guest,
      ),
    ).toMatchObject({
      found: true,
      order: { number: 'ORD-000015', items: [{ quantity: 1 }] },
    });

    const missing = setup();
    expect(
      await missing.service.run('orders.lookup', { orderNumber: '15' }, guest),
    ).toEqual({ found: false });
    expect(missing.db.select).not.toHaveBeenCalled();
  });

  it("sets a cart line with the product's own price and option", async () => {
    const { service, chatCart } = setup();
    const result = (await service.run(
      'cart.set',
      {
        items: [{ slug: 'black-sneakers', variantId: 'v42', quantity: 2 }],
      },
      guest,
    )) as any;
    expect(chatCart.apply).toHaveBeenCalledWith(
      guest,
      [
        {
          productId: 'p1',
          slug: 'black-sneakers',
          variantId: 'v42',
          name: 'Black Sneakers (Size: 42)',
          quantity: 2,
          unitPrice: 45000,
        },
      ],
      'NGN',
    );
    expect(result.lines).toHaveLength(1);
  });

  it("won't set an option the product doesn't have", async () => {
    const { service, chatCart } = setup();
    expect(
      await service.run(
        'cart.set',
        { items: [{ slug: 'black-sneakers', variantId: 'v99' }] },
        guest,
      ),
    ).toEqual({ error: 'That option is not one of its options.' });
    expect(chatCart.apply).not.toHaveBeenCalled();
  });

  it('gives a cart link only for a live chat on a shop with a website', async () => {
    const { service } = setup();
    expect(await service.run('cart.link', {}, guest)).toEqual({
      link: null,
      website: null,
    });
    expect(await service.run('cart.link', {}, live)).toEqual({
      link: `${SHOP}/cart/recover?token=t`,
      website: SHOP,
    });
    const noSite = setup({ storeUrl: null });
    expect(await noSite.service.run('cart.link', {}, live)).toEqual({
      link: null,
      website: null,
    });
  });

  it("passes a service's own message on, and keeps any other failure in", async () => {
    const { service, chatCart } = setup();
    chatCart.apply.mockRejectedValueOnce(
      new BadRequestException('Only 2 can be sent in one order.'),
    );
    expect(
      await service.run(
        'cart.set',
        {
          items: [{ slug: 'black-sneakers', variantId: 'v42', quantity: 5 }],
        },
        live,
      ),
    ).toEqual({ error: 'Only 2 can be sent in one order.' });

    chatCart.lines.mockRejectedValueOnce(new Error('db down'));
    expect(await service.run('cart.lines', {}, live)).toEqual({
      failed: true,
    });
  });
});
