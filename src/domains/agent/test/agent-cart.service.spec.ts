import {
  AgentCartService,
  cartSummary,
  lineName,
  type ChatCartScope,
} from '../services/agent-cart.service';

const live: ChatCartScope = {
  companyId: 'c1',
  storeId: 's1',
  conversationId: 'conv1',
  customerId: null,
  mode: 'live',
};
const tryScope: ChatCartScope = { ...live, mode: 'try' };

const queen = {
  productId: 'p1',
  variantId: 'v-queen',
  slug: 'oak-bed-frame',
  name: 'Oak bed frame (Size: Queen)',
  quantity: 1,
  unitPrice: 450000,
};
const mattress = {
  productId: 'p2',
  variantId: 'v-6x6',
  slug: 'orthopaedic-mattress',
  name: 'Orthopaedic mattress (Size: 6x6)',
  quantity: 1,
  unitPrice: 240000,
};

function setup(
  opts: {
    /** What each db.select() returns, in order. */
    selects?: unknown[];
  } = {},
) {
  const selects = [...(opts.selects ?? [])];
  const query = () => {
    const q: any = {};
    for (const m of ['from', 'where', 'orderBy', 'limit']) {
      q[m] = jest.fn(() => q);
    }
    const result = selects.shift() ?? [];
    q.then = (ok: any, fail: any) => Promise.resolve(result).then(ok, fail);
    return q;
  };
  const sets: any[] = [];
  const db = {
    select: jest.fn(query),
    update: jest.fn(() => ({
      set: jest.fn((values: any) => {
        sets.push(values);
        return { where: jest.fn(async () => undefined) };
      }),
    })),
  };
  const carts = {
    createCart: jest.fn(async () => ({ id: 'cart1' })),
    addItem: jest.fn(async () => undefined),
    updateItemQuantity: jest.fn(async () => undefined),
    removeItem: jest.fn(async () => undefined),
  };
  const store = new Map<string, unknown>();
  const cache = {
    get: jest.fn(async (k: string) => store.get(k)),
    set: jest.fn(async (k: string, v: unknown) => void store.set(k, v)),
  };
  const service = new AgentCartService(db as any, carts as any, cache as any);
  return { service, db, sets, carts, cache };
}

describe('AgentCartService', () => {
  describe('trying it in the admin', () => {
    it('keeps the cart in the cache: adds, changes and takes out', async () => {
      const { service, carts, cache, db } = setup();
      expect(await service.lines(tryScope)).toEqual([]);

      await service.apply(tryScope, [queen, mattress], 'NGN');
      await service.apply(tryScope, [{ ...queen, quantity: 2 }], 'NGN');
      const after = await service.apply(
        tryScope,
        [{ ...mattress, quantity: 0 }],
        'NGN',
      );

      expect(after).toEqual([
        {
          productId: 'p1',
          variantId: 'v-queen',
          name: 'Oak bed frame (Size: Queen)',
          quantity: 2,
          unitPrice: 450000,
        },
      ]);
      expect(await service.lines(tryScope)).toEqual(after);
      expect(cache.set).toHaveBeenCalledWith(
        'agent:try-cart:c1:conv1',
        expect.any(Array),
        { ttlSeconds: 86400 },
      );
      // Nothing the shop would see.
      expect(carts.createCart).not.toHaveBeenCalled();
      expect(db.select).not.toHaveBeenCalled();
    });
  });

  describe('live', () => {
    it("starts the chat's cart with its first choice", async () => {
      const { service, carts, sets } = setup({
        selects: [
          [], // no cart for this chat yet
          [], // its lines
          [{ ...queen, unitPrice: '450000.00' }], // after
        ],
      });
      const lines = await service.apply(live, [queen], 'NGN');

      expect(carts.createCart).toHaveBeenCalledWith('c1', 's1', {
        customerId: undefined,
        currency: 'NGN',
        channel: 'online',
      });
      expect(sets[0]).toEqual({ metadata: { agentConversationId: 'conv1' } });
      expect(carts.addItem).toHaveBeenCalledWith('c1', 's1', 'cart1', {
        productId: 'p1',
        variantId: 'v-queen',
        quantity: 1,
        slug: 'oak-bed-frame',
      });
      expect(lines[0].unitPrice).toBe(450000);
    });

    it('sets quantities in the same cart, and takes out at 0', async () => {
      const { service, carts } = setup({
        selects: [
          [{ id: 'cart1' }],
          [
            {
              id: 'line-q',
              productId: 'p1',
              variantId: 'v-queen',
              quantity: 1,
            },
            { id: 'line-m', productId: 'p2', variantId: 'v-6x6', quantity: 1 },
          ],
          [],
        ],
      });
      await service.apply(
        live,
        [
          { ...queen, quantity: 2 },
          { ...mattress, quantity: 0 },
          { ...queen, variantId: 'v-king', quantity: 1 },
        ],
        'NGN',
      );
      expect(carts.createCart).not.toHaveBeenCalled();
      expect(carts.updateItemQuantity).toHaveBeenCalledWith(
        'c1',
        's1',
        'cart1',
        'line-q',
        { quantity: 2 },
      );
      expect(carts.removeItem).toHaveBeenCalledWith(
        'c1',
        's1',
        'cart1',
        'line-m',
      );
      // Another option is another line.
      expect(carts.addItem).toHaveBeenCalledWith(
        'c1',
        's1',
        'cart1',
        expect.objectContaining({ variantId: 'v-king' }),
      );
    });

    it('makes no cart just to take something out', async () => {
      const { service, carts } = setup({ selects: [[]] });
      expect(
        await service.apply(live, [{ ...queen, quantity: 0 }], 'NGN'),
      ).toEqual([]);
      expect(carts.createCart).not.toHaveBeenCalled();
    });

    it('hands out the same link while it has time left', async () => {
      const token = 'a'.repeat(64);
      const { service, sets } = setup({
        selects: [
          [
            {
              id: 'cart1',
              recoveryToken: token,
              recoveryTokenExpiresAt: new Date(Date.now() + 24 * 3600_000),
            },
          ],
        ],
      });
      expect(await service.link(live, 'https://shop.example')).toBe(
        `https://shop.example/cart/recover?token=${token}`,
      );
      expect(sets[0].recoveryToken).toBe(token);
    });

    it('makes a new link when the old one is used or nearly gone', async () => {
      const { service } = setup({
        selects: [
          [{ id: 'cart1', recoveryToken: null, recoveryTokenExpiresAt: null }],
          [
            {
              id: 'cart1',
              recoveryToken: 'b'.repeat(64),
              recoveryTokenExpiresAt: new Date(Date.now() + 60_000),
            },
          ],
        ],
      });
      const first = await service.link(live, 'https://shop.example');
      const second = await service.link(live, 'https://shop.example');
      expect(first).toMatch(/token=[0-9a-f]{64}$/);
      expect(second).toMatch(/token=[0-9a-f]{64}$/);
      expect(second).not.toContain('b'.repeat(64));
    });

    it('has no link without a cart', async () => {
      const { service } = setup({ selects: [[]] });
      expect(await service.link(live, 'https://shop.example')).toBeNull();
    });
  });

  it('names a line as a person would say it', () => {
    expect(lineName('Brass arc floor lamp - Brass arc floor lamp')).toBe(
      'Brass arc floor lamp',
    );
    expect(lineName('Round wall mirror - Default Title')).toBe(
      'Round wall mirror',
    );
    expect(lineName('Orthopaedic mattress - 6x6')).toBe(
      'Orthopaedic mattress - 6x6',
    );
    expect(lineName('Scented candle')).toBe('Scented candle');
  });

  it('sums the cart in the shop currency', () => {
    expect(cartSummary([{ ...queen, quantity: 2 }, mattress], 'NGN')).toEqual({
      items: [
        { name: 'Oak bed frame (Size: Queen)', quantity: 2, price: '₦450,000' },
        {
          name: 'Orthopaedic mattress (Size: 6x6)',
          quantity: 1,
          price: '₦240,000',
        },
      ],
      subtotal: '₦1,140,000',
    });
  });
});
