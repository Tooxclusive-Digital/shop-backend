// The cart and customer services reach nanoid (ESM).
jest.mock('nanoid', () => ({ nanoid: () => 'testref1' }));

/// <reference types="jest" />
import {
  AgentToolsService,
  AgentToolScope,
  pickVariant,
  searchWords,
} from '../services/agent-tools.service';
import { stateFor } from '../nigeria-places';

const SHOP = 'https://ivorylane.example';

const sneakers = (over: Record<string, unknown> = {}) => ({
  id: 'p1',
  storeId: 's1',
  name: 'Black Sneakers',
  slug: 'black-sneakers',
  productType: 'variable',
  description: '<p>Soft <b>leather</b>&nbsp;sneakers.</p>',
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
    knowledge?: string;
    /** What each db.select() returns, in order. */
    selects?: unknown[];
    /** What's in the chat's cart already. */
    cart?: Array<Record<string, any>>;
  } = {},
) {
  const where = jest.fn(async () => undefined);
  const selects = [...(opts.selects ?? [])];
  const read = () => {
    const q: any = {};
    for (const m of ['from', 'leftJoin', 'innerJoin', 'where', 'limit']) {
      q[m] = jest.fn(() => q);
    }
    const result = selects.shift() ?? [];
    q.then = (ok: any, fail: any) => Promise.resolve(result).then(ok, fail);
    return q;
  };
  const db = {
    update: jest.fn(() => ({ set: jest.fn(() => ({ where })) })),
    select: jest.fn(read),
  };
  const products = {
    listProducts: jest.fn(async () => [listRow]),
    getStoreCurrency: jest.fn(async () => 'NGN'),
    getProductWithRelationsBySlug: jest.fn(async () =>
      opts.product === undefined ? sneakers() : opts.product,
    ),
    listCollectionProductsByCategorySlug: jest.fn(),
  };
  const bundles = {
    withBundleListingPrices: jest.fn(
      async (_c: string, list: unknown[]) => list,
    ),
  };
  const shipping = {
    listForState: jest.fn(async () => [
      {
        name: 'Abuja express',
        pricingMode: 'flat',
        price: '3500.00',
        freeShippingThreshold: '100000.00',
      },
      {
        name: 'Nationwide',
        pricingMode: 'weight',
        price: '0',
        freeShippingThreshold: null,
      },
    ]),
  };
  const pickup = { listStorefront: jest.fn(async () => []) };
  const stores = {
    getPrimaryStoreUrl: jest.fn(async () => ({
      url: opts.storeUrl === undefined ? `${SHOP}/` : opts.storeUrl,
    })),
    getStoreById: jest.fn(async () => ({
      name: 'Ivory Lane',
      storeEmail: 'hello@ivorylane.example',
    })),
  };
  const paymentMethods = {
    getCheckoutMethods: jest.fn(async () => ({
      methods: [
        { method: 'gateway', provider: 'paystack' },
        {
          method: 'bank_transfer',
          bankDetails: {
            bankName: 'GTBank',
            accountName: 'Ivory Lane Ltd',
            accountNumber: '0123456789',
          },
        },
      ],
    })),
  };
  const storefrontConfig = {
    getResolvedByStoreId: jest.fn(async () => ({
      footer: { contacts: { lines: ['+234 801 234 5678'] } },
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
  // The chat's cart, kept in memory as a Try one is.
  let cartLines = [...(opts.cart ?? [])];
  const chatCart = {
    lines: jest.fn(async () => cartLines),
    apply: jest.fn(async (_scope: unknown, changes: any[]) => {
      for (const c of changes) {
        const rest = cartLines.filter(
          (l) => l.productId !== c.productId || l.variantId !== c.variantId,
        );
        cartLines =
          c.quantity > 0
            ? [
                ...rest,
                {
                  productId: c.productId,
                  variantId: c.variantId,
                  name: c.name,
                  quantity: c.quantity,
                  unitPrice: c.unitPrice,
                },
              ]
            : rest;
      }
      return cartLines;
    }),
    link: jest.fn(async (_scope: unknown, base: string) =>
      cartLines.length ? `${base}/cart/recover?token=${'a'.repeat(64)}` : null,
    ),
  };
  const settings = {
    get: jest.fn(async () =>
      opts.knowledge === undefined ? null : { knowledge: opts.knowledge },
    ),
  };

  const service = new AgentToolsService(
    db as any,
    products as any,
    bundles as any,
    {} as any,
    shipping as any,
    pickup as any,
    stores as any,
    paymentMethods as any,
    storefrontConfig as any,
    customers as any,
    chatCart as any,
    {} as any,
    settings as any,
  );
  return {
    service,
    db,
    products,
    customers,
    chatCart,
    stores,
    shipping,
    pickup,
  };
}

const guest: AgentToolScope = {
  companyId: 'c1',
  storeId: 's1',
  conversationId: 'conv1',
  customerId: null,
  mode: 'try',
};
const signedIn: AgentToolScope = { ...guest, customerId: 'cust1' };
const live: AgentToolScope = { ...signedIn, mode: 'live' };

// "No counts" means no quantity of any kind, under any name.
const noCounts = (result: unknown) =>
  expect(JSON.stringify(result)).not.toMatch(/stock_quantity|"stock"|"3"/);

describe('AgentToolsService', () => {
  describe('products', () => {
    it("searches the store's own storefront catalogue", async () => {
      const { service, products } = setup();
      await service.runTool('search_products', { query: 'sneakers' }, guest);
      expect(products.listProducts).toHaveBeenCalledWith('c1', 's1', {
        search: 'sneakers',
        limit: 5,
        offset: 0,
        channel: 'storefront',
      });
    });

    it("gives prices in the store's currency and links on its own domain", async () => {
      const { service } = setup();
      const result: any = await service.runTool(
        'search_products',
        { query: 'sneakers' },
        guest,
      );
      expect(result.products[0]).toMatchObject({
        name: 'Black Sneakers',
        price: '₦40,000',
        wasPrice: '₦45,000',
        inStock: true,
        about: 'Soft leather sneakers.',
        // Each size with its own price and stock: "size 43" is sold out
        // even though the product is in stock.
        variants: [
          { option: 'Size: 42', price: '₦45,000', inStock: true },
          { option: 'Size: 43', price: '₦45,000', inStock: false },
        ],
        link: `${SHOP}/products/black-sneakers`,
      });
      expect(result.products[0]).not.toHaveProperty('amount');
      noCounts(result);
    });

    it('lists what the shop sells when asked for nothing in particular', async () => {
      const { service, products } = setup();
      const result: any = await service.runTool('search_products', {}, guest);
      expect(products.listProducts).toHaveBeenCalledWith(
        'c1',
        's1',
        expect.objectContaining({ search: '' }),
      );
      expect(result.products[0].name).toBe('Black Sneakers');
    });

    it('keeps only what fits under a price', async () => {
      const { service } = setup();
      const under: any = await service.runTool(
        'search_products',
        { query: 'sneakers', maxPrice: 50000 },
        guest,
      );
      expect(under.products.map((p: any) => p.name)).toEqual([
        'Black Sneakers',
      ]);
      const none: any = await service.runTool(
        'search_products',
        { maxPrice: 20000 },
        guest,
      );
      expect(none.products).toEqual([]);
      expect(none.note).toMatch(/under ₦20,000/);
    });

    it('searches what shops call it too: "beddings" for a bedsheet set', async () => {
      const { service, products } = setup();
      await service.runTool('search_products', { query: 'beddings' }, guest);
      const searched = products.listProducts.mock.calls.map(
        (c: any[]) => c[2].search,
      );
      expect(searched).toEqual(
        expect.arrayContaining(['beddings', 'bedding', 'bedsheet']),
      );
    });

    it('finds "beds" when the product is called "Oak king bed"', async () => {
      const { service, products } = setup();
      const bed = {
        ...listRow,
        id: 'p2',
        name: 'Oak king bed',
        slug: 'oak-king-bed',
      };
      products.listProducts.mockImplementation((async (
        _c: string,
        _s: string,
        q: { search: string },
      ) => (q.search === 'bed' ? [bed] : [])) as any);
      const result: any = await service.runTool(
        'search_products',
        { query: 'beds' },
        guest,
      );
      expect(result.products.map((p: any) => p.name)).toEqual(['Oak king bed']);
    });

    it('ranks products matching more of the words first', async () => {
      const { service, products } = setup();
      const sneakers = {
        ...listRow,
        id: 'a',
        name: 'White sneakers',
        slug: 'white-sneakers',
      };
      const black = {
        ...listRow,
        id: 'b',
        name: 'Black sneakers',
        slug: 'black-sneakers',
      };
      products.listProducts.mockImplementation((async (
        _c: string,
        _s: string,
        q: { search: string },
      ) =>
        q.search === 'sneaker'
          ? [sneakers, black]
          : q.search === 'black'
            ? [black]
            : []) as any);
      const result: any = await service.runTool(
        'search_products',
        { query: 'black sneakers' },
        guest,
      );
      expect(result.products.map((p: any) => p.name)).toEqual([
        'Black sneakers',
        'White sneakers',
      ]);
    });

    it("gives no link when the store has no website, and doesn't invent one", async () => {
      const { service } = setup({ storeUrl: null });
      const result: any = await service.runTool(
        'search_products',
        { query: 'sneakers' },
        guest,
      );
      expect(result.products[0].link).toBeNull();
    });

    it("won't show a product from the company's other store", async () => {
      const { service } = setup({ product: sneakers({ storeId: 's2' }) });
      const result: any = await service.runTool(
        'get_product',
        { product: 'black-sneakers' },
        guest,
      );
      // The slug lookup misses, and the search fallback finds the same
      // other-store product, which is refused again.
      expect(result.error).toMatch(/No product called/);
    });

    it('shows each option with its price and stock, but never counts', async () => {
      const { service } = setup();
      const result: any = await service.runTool(
        'get_product',
        { product: 'black-sneakers' },
        guest,
      );
      expect(result.variants).toEqual([
        { id: 'v42', option: 'Size: 42', price: '₦45,000', inStock: true },
        { id: 'v43', option: 'Size: 43', price: '₦45,000', inStock: false },
      ]);
      expect(result.description).toBe('Soft leather sneakers.');
      noCounts(result);
    });

    it('says whether one option is in stock', async () => {
      const { service } = setup();
      const result: any = await service.runTool(
        'check_availability',
        { product: 'black-sneakers', option: 'size 43' },
        guest,
      );
      expect(result).toMatchObject({
        option: 'Size: 43',
        inStockOnline: false,
        pickupAt: [],
      });
      noCounts(result);
    });
  });

  describe('delivery', () => {
    it("prices delivery in the store's currency, as checkout does", async () => {
      const { service } = setup();
      const result: any = await service.runTool(
        'get_delivery_options',
        { state: 'FCT' },
        guest,
      );
      expect(result.options).toEqual([
        {
          name: 'Abuja express',
          fee: '₦3,500',
          freeDelivery: 'Free when the order comes to ₦100,000 or more',
        },
        { name: 'Nationwide', fee: 'Priced by weight at checkout' },
      ]);
    });

    it('looks a city up as its state', async () => {
      const { service, shipping } = setup();
      const result: any = await service.runTool(
        'get_delivery_options',
        { state: 'Osogbo' },
        guest,
      );
      expect(shipping.listForState).toHaveBeenCalledWith('c1', 's1', 'Osun');
      expect(result.state).toBe('Osun');
    });
  });

  describe("a guest's order", () => {
    const order = {
      id: 'o1',
      orderNumber: 'ORD-000015',
      status: 'paid',
      total: '450000.00',
      currency: 'NGN',
      createdAt: new Date('2026-11-15T10:00:00Z'),
      shippingAddress: {
        phone: '+234 803 777 0142',
        address1: '12 Admiralty Way',
      },
      billingAddress: null,
      customerPhone: null,
    };

    it('shows it when the number and the phone on it both match', async () => {
      const { service } = setup({
        selects: [[order], [{ name: 'Oak bed frame (Queen)', quantity: 1 }]],
      });
      const result: any = await service.runTool(
        'get_order_status',
        { orderNumber: '15', phone: '08037770142' },
        guest,
      );
      expect(result).toEqual({
        found: true,
        number: 'ORD-000015',
        status: 'paid',
        placed: '2026-11-15',
        total: '₦450,000',
        items: ['1 × Oak bed frame (Queen)'],
      });
      // Never the address.
      expect(JSON.stringify(result)).not.toMatch(/Admiralty/);
    });

    it('says the same thing for a wrong phone as for no order', async () => {
      const wrongPhone = setup({ selects: [[order]] });
      const noOrder = setup({ selects: [[]] });
      const a: any = await wrongPhone.service.runTool(
        'get_order_status',
        { orderNumber: 'ORD-000015', phone: '08030000000' },
        guest,
      );
      const b: any = await noOrder.service.runTool(
        'get_order_status',
        { orderNumber: 'ORD-999999', phone: '08037770142' },
        guest,
      );
      expect(a).toEqual(b);
      expect(a.found).toBe(false);
    });
  });

  describe('places', () => {
    it('knows the state of a city or area', () => {
      expect(stateFor('Osogbo')).toBe('Osun');
      expect(stateFor('Lekki phase 1')).toBe('Lagos');
      expect(stateFor('Benin City')).toBe('Edo');
      expect(stateFor('Gwarinpa, Abuja')).toBe('FCT');
      expect(stateFor('Port Harcourt')).toBe('Rivers');
      // A state, or a place it doesn't know, is left as it was.
      expect(stateFor('Kano')).toBe('Kano');
      expect(stateFor('Ogun state')).toBe('Ogun state');
    });
  });

  describe('the shop', () => {
    it("gives the shop's payment details and the merchant's own rules", async () => {
      const { service, pickup } = setup({
        knowledge: 'Returns within 7 days.',
      });
      pickup.listStorefront.mockResolvedValueOnce([
        {
          name: 'Lekki showroom',
          address1: '12 Admiralty Way',
          address2: null,
          state: 'Lagos',
          instructions: null,
        },
      ] as any);
      const result: any = await service.runTool('get_store_info', {}, guest);
      expect(result).toMatchObject({
        name: 'Ivory Lane',
        website: SHOP,
        contact: ['+234 801 234 5678'],
        shopRules: 'Returns within 7 days.',
      });
      // Pickup addresses, for "where is your warehouse?".
      expect(result.pickupPoints).toEqual([
        { name: 'Lekki showroom', address: '12 Admiralty Way', state: 'Lagos' },
      ]);
      // Delivery at a glance, for "is delivery free?" before a state.
      expect(result.delivery[0]).toMatchObject({
        name: 'Abuja express',
        fee: '₦3,500',
        freeDelivery: 'Free when the order comes to ₦100,000 or more',
      });
      expect(result.payment).toEqual([
        { method: 'Card online' },
        {
          method: 'Bank transfer',
          bank: 'GTBank',
          accountName: 'Ivory Lane Ltd',
          accountNumber: '0123456789',
        },
      ]);
    });

    it('says to hand over when the merchant wrote no rules', async () => {
      const { service } = setup();
      const result: any = await service.runTool('get_store_info', {}, guest);
      expect(result.shopRules).toMatch(/hand over/);
    });
  });

  describe("the customer's orders", () => {
    it("looks up nobody's orders for a guest", async () => {
      const { service, customers } = setup();
      const result: any = await service.runTool(
        'get_my_orders',
        { customerId: 'cust2' },
        guest,
      );
      expect(result.signedIn).toBe(false);
      expect(customers.listCustomerOrders).not.toHaveBeenCalled();
    });

    it("reads only the context's customer, whatever the arguments say", async () => {
      const { service, customers } = setup();
      const result: any = await service.runTool(
        'get_my_orders',
        { customerId: 'cust2', companyId: 'c2' },
        signedIn,
      );
      expect(customers.listCustomerOrders).toHaveBeenCalledWith(
        { id: 'cust1', companyId: 'c1', email: '' },
        's1',
        { limit: 5 },
      );
      // orders.total is in naira, not kobo.
      expect(result.orders).toEqual([
        {
          number: '1042',
          status: 'fulfilled',
          placed: '2026-11-10',
          total: '₦45,000',
          items: ['1 × Black Sneakers - 42'],
        },
      ]);
    });
  });

  describe("the chat's cart", () => {
    const sneakers42 = {
      productId: 'p1',
      variantId: 'v42',
      name: 'Black Sneakers (Size: 42)',
      quantity: 1,
      unitPrice: 45000,
    };

    it('keeps a choice in the cart, with no link', async () => {
      const { service, chatCart } = setup();
      const result: any = await service.runTool(
        'update_cart',
        { items: [{ product: 'black-sneakers', option: '42', quantity: 2 }] },
        live,
      );
      expect(chatCart.apply).toHaveBeenCalledWith(
        live,
        [{ ...sneakers42, slug: 'black-sneakers', quantity: 2 }],
        'NGN',
      );
      expect(result).toEqual({
        items: [
          { name: 'Black Sneakers (Size: 42)', quantity: 2, price: '₦45,000' },
        ],
        subtotal: '₦90,000',
      });
      expect(chatCart.link).not.toHaveBeenCalled();
    });

    it('links everything chosen earlier, however long ago', async () => {
      const { service, chatCart } = setup({ cart: [sneakers42] });
      const result: any = await service.runTool('make_checkout_link', {}, live);
      expect(chatCart.apply).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        items: [
          { name: 'Black Sneakers (Size: 42)', quantity: 1, price: '₦45,000' },
        ],
        subtotal: '₦45,000',
        note: 'Delivery is added at checkout.',
      });
      expect(result.link).toMatch(
        new RegExp(`^${SHOP}/cart/recover\\?token=[0-9a-f]{64}$`),
      );
    });

    it('adds what was chosen with the link, and keeps the rest', async () => {
      const { service, chatCart } = setup({
        cart: [{ ...sneakers42, productId: 'p0', variantId: 'v0' }],
      });
      const result: any = await service.runTool(
        'make_checkout_link',
        { items: [{ product: 'black-sneakers', option: '42' }] },
        signedIn,
      );
      expect(chatCart.apply).toHaveBeenCalled();
      expect(result.items).toHaveLength(2);
      expect(result.subtotal).toBe('₦90,000');
      // Trying it: a placeholder, never a real link.
      expect(result.link).toBe('[checkout link]');
      expect(chatCart.link).not.toHaveBeenCalled();
    });

    it('takes an item out at 0, sold out or not', async () => {
      const { service, chatCart } = setup({
        cart: [sneakers42, { ...sneakers42, variantId: 'v43' }],
      });
      const result: any = await service.runTool(
        'update_cart',
        { items: [{ product: 'black-sneakers', option: '43', quantity: 0 }] },
        live,
      );
      expect(chatCart.apply.mock.calls[0][1][0]).toMatchObject({
        variantId: 'v43',
        quantity: 0,
      });
      expect(result.items).toEqual([
        { name: 'Black Sneakers (Size: 42)', quantity: 1, price: '₦45,000' },
      ]);
    });

    it('sends no link to an empty cart', async () => {
      const { service, chatCart } = setup();
      const result: any = await service.runTool('make_checkout_link', {}, live);
      expect(result.error).toMatch(/Nothing has been chosen/);
      expect(chatCart.link).not.toHaveBeenCalled();
    });

    it('makes no cart for a shop with no website', async () => {
      const { service, chatCart } = setup({ storeUrl: null });
      const result: any = await service.runTool(
        'make_checkout_link',
        { items: [{ product: 'black-sneakers', option: '42' }] },
        live,
      );
      expect(result.error).toMatch(/no website/);
      expect(chatCart.apply).not.toHaveBeenCalled();
    });

    it('asks for the option, and refuses one out of stock', async () => {
      const { service, chatCart } = setup();
      const noOption: any = await service.runTool(
        'update_cart',
        { items: [{ product: 'black-sneakers' }] },
        live,
      );
      expect(noOption.problems[0]).toMatch(/needs an option chosen/);
      const soldOut: any = await service.runTool(
        'update_cart',
        { items: [{ product: 'black-sneakers', option: '43' }] },
        live,
      );
      expect(soldOut.problems[0]).toMatch(/out of stock/);
      // Size 42 has 3: 25 is refused, saying the 3 one order can send, so
      // the customer can take those or ask the team for the rest.
      const tooMany: any = await service.runTool(
        'make_checkout_link',
        { items: [{ product: 'black-sneakers', option: '42', quantity: 25 }] },
        live,
      );
      expect(tooMany.problems[0]).toMatch(/at most 3 .*, not 25/);
      expect(tooMany.problems[0]).toMatch(/hand_over \(needs_person\)/);
      expect(chatCart.apply).not.toHaveBeenCalled();
    });
  });

  it('records a handover with its reason and kind', async () => {
    const { service } = setup();
    expect(
      await service.runTool(
        'hand_over',
        { reason: 'Asks whether we assemble', kind: 'cant_answer' },
        guest,
      ),
    ).toEqual({
      handedOver: true,
      reason: 'Asks whether we assemble',
      kind: 'cant_answer',
    });
    // No kind, or a wrong one: a person sees it.
    expect(
      await service.runTool(
        'hand_over',
        { reason: 'Wants a refund for order 1042' },
        guest,
      ),
    ).toEqual({
      handedOver: true,
      reason: 'Wants a refund for order 1042',
      kind: 'needs_person',
    });
  });
});

describe('searchWords', () => {
  it('keeps the words worth searching, in the singular', () => {
    expect(searchWords('Do you have any beds?')).toEqual(['bed']);
    expect(searchWords("Kids' shoes and dresses")).toEqual([
      'kid',
      'shoe',
      'dress',
    ]);
    expect(searchWords('black sneakers')).toEqual(['black', 'sneaker']);
    // "tv" is short but a product word.
    expect(searchWords('tv stand')).toEqual(['tv', 'stand']);
    expect(searchWords('glass')).toEqual(['glass']);
    expect(searchWords('accessories')).toEqual(['accessory']);
  });
});

describe('pickVariant', () => {
  const v = (id: string, ...options: Array<[string, string]>) =>
    ({
      id,
      attributes: options.map(([name, option]) => ({ id: 0, name, option })),
    }) as any;
  const shoes = [v('a', ['Size', '42']), v('b', ['Size', '43'])];
  const dresses = [
    v('r-s', ['Colour', 'Red'], ['Size', 'S']),
    v('r-m', ['Colour', 'Red'], ['Size', 'M']),
    v('n-m', ['Colour', 'Navy Blue'], ['Size', 'M']),
  ];

  it('matches whole option values, by id or by words', () => {
    expect(pickVariant(shoes, '42')?.id).toBe('a');
    expect(pickVariant(shoes, 'size 43 please')?.id).toBe('b');
    expect(pickVariant(shoes, 'b')?.id).toBe('b');
    expect(pickVariant(shoes, '4')).toBeNull();
  });

  it('needs enough to tell options apart', () => {
    expect(pickVariant(dresses, 'red M')?.id).toBe('r-m');
    expect(pickVariant(dresses, 'navy blue')?.id).toBe('n-m');
    expect(pickVariant(dresses, 'red')).toBeNull();
    expect(pickVariant(dresses, 'M')).toBeNull();
  });

  it('picks the most specific size when one name holds another', () => {
    const mattress = [
      'Twin',
      'Twin XL',
      'Full',
      'Queen',
      'King',
      'Cal King',
      'Grand King',
      'US King',
      'UK King',
    ].map((size) => v(size.toLowerCase().replace(' ', '-'), ['Size', size]));
    expect(pickVariant(mattress, 'Grand King')?.id).toBe('grand-king');
    expect(pickVariant(mattress, 'the grand king size')?.id).toBe('grand-king');
    expect(pickVariant(mattress, 'Cal King')?.id).toBe('cal-king');
    expect(pickVariant(mattress, 'US King')?.id).toBe('us-king');
    expect(pickVariant(mattress, 'King')?.id).toBe('king');
    expect(pickVariant(mattress, 'Twin XL')?.id).toBe('twin-xl');
    expect(pickVariant(mattress, 'twin')?.id).toBe('twin');
  });

  it('takes a shorter name for one option, never for two', () => {
    const duvet = [
      v('twin', ['Size', 'Twin']),
      v('fq', ['Size', 'Full/Queen']),
      v('king', ['Size', 'King']),
    ];
    expect(pickVariant(duvet, 'Full')?.id).toBe('fq');
    expect(pickVariant(duvet, 'queen')?.id).toBe('fq');
    const two = [
      v('fq', ['Size', 'Full/Queen']),
      v('qk', ['Size', 'Queen/King']),
    ];
    expect(pickVariant(two, 'queen')).toBeNull();
  });
});
