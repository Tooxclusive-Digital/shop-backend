import { PgDialect } from 'drizzle-orm/pg-core';
import { CartItemMutationService } from '../cart-item-mutation.service';

type Line = { id: string; quantity: number } | null;

const variant = { id: 'variant-1', productId: 'product-1', regularPrice: '10' };
const product = { id: 'product-1', name: 'Candle', productType: 'variable' };
const input = { slug: 'candle', variantId: 'variant-1', quantity: 1 } as any;

const tick = () => new Promise((resolve) => setTimeout(resolve, 1));

/**
 * A database that behaves as Postgres does where it matters here: work
 * sent to a transaction that has ended fails, and so does anything after
 * a failed statement, unless that statement had a savepoint.
 */
function database(update: () => Line, insert: () => string) {
  const open = { now: 0, most: 0 };

  const writer = (tx: { ended: boolean; broken: boolean }) => {
    const run = async <T>(work: () => T): Promise<T> => {
      await tick();
      if (tx.ended) throw new Error('transaction has ended');
      if (tx.broken) throw new Error('current transaction is aborted');
      try {
        return work();
      } catch (err) {
        tx.broken = true;
        throw err;
      }
    };
    return {
      update: () => ({
        set: () => ({
          where: () => ({
            returning: () => ({
              execute: () =>
                run(() => {
                  const line = update();
                  return line ? [{ id: line.id }] : [];
                }),
            }),
          }),
        }),
      }),
      insert: () => ({
        values: () => ({
          returning: () => ({ execute: () => run(() => [{ id: insert() }]) }),
        }),
      }),
      transaction: async (work: (save: unknown) => Promise<unknown>) => {
        try {
          return await work(writer(tx));
        } catch (err) {
          tx.broken = false; // back to the savepoint
          throw err;
        }
      },
    };
  };

  const db = {
    select: () => ({ from: () => ({ where: async () => [product] }) }),
    // The cart's "last active" time, outside the transaction.
    update: () => ({ set: () => ({ where: () => ({ execute: tick }) }) }),
    query: {
      productVariants: { findFirst: async () => variant },
      cartItems: { findFirst: async () => null },
    },
    transaction: async (work: (tx: unknown) => Promise<unknown>) => {
      const tx = { ended: false, broken: false };
      open.now += 1;
      open.most = Math.max(open.most, open.now);
      try {
        return await work(writer(tx));
      } finally {
        tx.ended = true;
        open.now -= 1;
      }
    },
  };
  return { db, open };
}

const service = (db: unknown) =>
  new CartItemMutationService(
    db as any,
    { bumpCompanyVersion: jest.fn() } as any,
    { logAction: jest.fn() } as any,
    {
      getCartByIdOrThrow: async () => ({
        channel: 'pos',
        originInventoryLocationId: 'till',
      }),
    } as any,
    { recalculateTotals: async () => 'totals' } as any,
    { assertAvailable: jest.fn() } as any,
    {} as any,
    {} as any,
  );

describe('CartItemMutationService.addItem', () => {
  it('keeps shoppers who add at the same moment apart', async () => {
    let lines = 0;
    const { db, open } = database(
      () => null,
      () => `line-${++lines}`,
    );
    const carts = service(db);
    const add = (cart: string) =>
      carts.addItem('company-1', 'store-1', cart, input);

    await Promise.all(['a', 'b', 'c', 'd'].map(add));
    expect(open.most).toBeGreaterThan(1);
    expect(lines).toBe(4);

    // Nothing of theirs is left behind for the next shopper.
    expect((carts as any).db).toBe(db);
    await expect(add('e')).resolves.toBeDefined();
  });

  it('adds to the line when another request made it first', async () => {
    const line = { id: 'line-1', quantity: 1 };
    let made = false;
    const { db } = database(
      () => {
        if (!made) return null;
        line.quantity += 1;
        return line;
      },
      () => {
        made = true;
        throw Object.assign(new Error('duplicate key'), { code: '23505' });
      },
    );

    await expect(
      service(db).addItem('company-1', 'store-1', 'cart-1', input),
    ).resolves.toBeDefined();
    expect(line.quantity).toBe(2);
  });

  it("only adds the shop's own products", async () => {
    const { db } = database(
      () => null,
      () => 'line-1',
    );
    let asked: any;
    const noneHere = {
      ...db,
      select: () => ({
        from: () => ({
          where: async (w: unknown) => {
            asked = w;
            return [];
          },
        }),
      }),
    };
    await expect(
      service(noneHere).addItem('company-1', 'shop-b', 'cart-1', input),
    ).rejects.toThrow('Product not found');
    const { sql, params } = new PgDialect().sqlToQuery(asked);
    expect(sql).toContain('"products"."store_id" = ');
    expect(params).toEqual(['company-1', 'shop-b', 'candle']);
  });
});
