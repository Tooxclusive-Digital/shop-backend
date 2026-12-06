/// <reference types="jest" />
import { BadRequestException } from '@nestjs/common';
import {
  InventoryStockService,
  sumQtyByVariant,
} from '../inventory-stock.service';

/**
 * A stand-in for a Drizzle db/transaction. Every query-builder call
 * returns the same chain; the terminal step (`.execute()`, or awaiting an
 * insert directly) resolves to the next scripted result, in the order the
 * service issues its queries. Every call is recorded so tests can assert
 * what was written (e.g. the object passed to `.set()`).
 */
function fakeDb(results: unknown[]) {
  const queue = [...results];
  const calls: Array<[string, ...unknown[]]> = [];
  const chain: any = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop === 'then') {
          const value = queue.shift();
          return (resolve: any, reject: any) =>
            Promise.resolve(value).then(resolve, reject);
        }
        if (prop === 'execute') {
          return () => Promise.resolve(queue.shift());
        }
        if (prop === 'transaction') {
          return (cb: (tx: any) => unknown) => cb(chain);
        }
        return (...args: unknown[]) => {
          calls.push([prop, ...args]);
          return chain;
        };
      },
    },
  );
  const sets = () => calls.filter((c) => c[0] === 'set').map((c) => c[1]);
  return { db: chain, calls, sets, remaining: () => queue.length };
}

function makeService(db: any) {
  const cache = { bumpCompanyVersion: jest.fn() };
  const ledger = { logInTx: jest.fn() };
  const service = new InventoryStockService(
    db,
    cache as any,
    {} as any,
    {} as any,
    ledger as any,
  );
  return { service, cache, ledger };
}

describe('sumQtyByVariant', () => {
  it('adds up lines of the same variant and skips empty ones', () => {
    const totals = sumQtyByVariant([
      { variantId: 'v1', quantity: 2 },
      { variantId: 'v1', quantity: '3' },
      { variantId: 'v2', quantity: 1 },
      { variantId: null, quantity: 4 },
      { variantId: 'v3', quantity: 0 },
    ]);
    expect([...totals]).toEqual([
      ['v1', 5],
      ['v2', 1],
    ]);
  });
});

describe('reserveForOrderInTx', () => {
  it('refuses when there is some stock but less than needed', async () => {
    const { db } = fakeDb([
      [], // no existing reservation
      [], // guarded UPDATE matched nothing
      [{ available: 3, reserved: 0, safetyStock: 0 }],
    ]);
    const { service, ledger } = makeService(db);

    await expect(
      service.reserveForOrderInTx(db, 'c1', 'o1', 'l1', 'v1', 5),
    ).rejects.toThrow('3 available, 5 needed');
    // No phantom hold: nothing logged, no reservation row written.
    expect(ledger.logInTx).not.toHaveBeenCalled();
  });

  it('clears an old deadline when it reuses a reservation row', async () => {
    const { db, calls } = fakeDb([[], [{ id: 'i1' }], undefined]);
    const { service } = makeService(db);

    await service.reserveForOrderInTx(db, 'c1', 'o1', 'l1', 'v1', 2);

    const upsert = calls.find((c) => c[0] === 'onConflictDoUpdate');
    expect((upsert?.[1] as any).set).toMatchObject({
      status: 'reserved',
      expiresAt: null,
    });
  });
});

describe('releaseReservationInTx', () => {
  it('shrinks the row on a partial release instead of deleting it', async () => {
    const { db, sets, calls } = fakeDb([
      [{ id: 'r1', quantity: 5 }], // the order's hold
      [{ id: 'i1', reserved: 5 }], // the location's count, locked
      undefined, // count lowered
      undefined, // row shrunk
    ]);
    const { service } = makeService(db);

    await service.releaseReservationInTx(db, 'c1', 'o1', 'l1', 'v1', 2);

    expect(sets()).toContainEqual({ quantity: 3 });
    expect(calls.some((c) => c[0] === 'delete')).toBe(false);
  });

  it('marks a fully released row with its outcome', async () => {
    const { db, sets } = fakeDb([
      [{ id: 'r1', quantity: 2 }],
      [{ id: 'i1', reserved: 2 }],
      undefined,
      undefined,
    ]);
    const { service } = makeService(db);

    await service.releaseReservationInTx(
      db,
      'c1',
      'o1',
      'l1',
      'v1',
      2,
      null,
      null,
      'expired',
    );

    expect(sets()).toContainEqual({ status: 'expired' });
  });

  it('releases only what the order holds, not other orders’ holds', async () => {
    const { db, sets, remaining } = fakeDb([
      [{ id: 'r1', quantity: 1 }], // this order holds 1
      [{ id: 'i1', reserved: 4 }], // 3 more held by other orders
      undefined,
      undefined,
    ]);
    const { service, ledger } = makeService(db);

    await service.releaseReservationInTx(db, 'c1', 'o1', 'l1', 'v1', 3);

    expect(ledger.logInTx).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ type: 'release', deltaReserved: -1 }),
    );
    expect(sets()).toContainEqual({ status: 'released' });
    expect(remaining()).toBe(0);
  });

  it('leaves the count alone when the order holds nothing there', async () => {
    const { db, sets, remaining } = fakeDb([[]]);
    const { service, ledger } = makeService(db);

    await service.releaseReservationInTx(db, 'c1', 'o1', 'l1', 'v1', 2);

    expect(sets()).toEqual([]);
    expect(ledger.logInTx).not.toHaveBeenCalled();
    expect(remaining()).toBe(0);
  });

  it('still releases when the count is already short of the hold', async () => {
    const { db, sets } = fakeDb([
      [{ id: 'r1', quantity: 2 }],
      [{ id: 'i1', reserved: 1 }], // drifted below the hold
      undefined,
      undefined,
    ]);
    const { service, ledger } = makeService(db);

    await service.releaseReservationInTx(db, 'c1', 'o1', 'l1', 'v1', 2);

    expect(ledger.logInTx).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        deltaReserved: -1,
        meta: { countWasShort: 1 },
      }),
    );
    expect(sets()).toContainEqual({ status: 'released' });
  });
});

describe('fulfillFromReservationInTx', () => {
  it('names the item and location when the stock on hand is short', async () => {
    const { db, sets } = fakeDb([
      [{ id: 'i1', available: 1, reserved: 2 }],
      [{ product: 'Wrap dress', variant: 'S', location: 'Main shop' }],
    ]);
    const { service } = makeService(db);

    await expect(
      service.fulfillFromReservationInTx(db, 'c1', 'l1', 'v1', 2),
    ).rejects.toThrow(
      'Wrap dress — S: Main shop has 1, and this order needs 2.',
    );
    expect(sets()).toEqual([]);
  });

  it('fulfils goods on hand even when the held count fell short', async () => {
    const { db, remaining } = fakeDb([
      [{ id: 'i1', available: 3, reserved: 1 }],
      undefined, // stock deducted
    ]);
    const { service, ledger } = makeService(db);

    await service.fulfillFromReservationInTx(db, 'c1', 'l1', 'v1', 2);

    expect(ledger.logInTx).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        type: 'fulfill',
        deltaAvailable: -2,
        deltaReserved: -1,
        meta: { countWasShort: 1 },
      }),
    );
    expect(remaining()).toBe(0);
  });
});

describe('sweepExpiredReservations', () => {
  it('releases and cancels an order that is still unpaid', async () => {
    const { db, sets, calls, remaining } = fakeDb([
      [{ orderId: 'o1', companyId: 'c1' }], // expired holds
      [{ status: 'pending_payment' }], // order, locked
      [], // no succeeded payment
      [], // no paid invoice
      [{ id: 'r1', quantity: 2, locationId: 'l1', productVariantId: 'v1' }],
      [{ id: 'r1', quantity: 2 }], // the hold, for its release
      [{ id: 'i1', reserved: 2 }], // the location's count, locked
      undefined, // count lowered
      undefined, // row marked expired
      undefined, // order cancelled
      undefined, // order event inserted
    ]);
    const { service, cache } = makeService(db);

    await service.sweepExpiredReservations();

    expect(sets()).toContainEqual({ status: 'expired' });
    expect(sets()).toContainEqual(
      expect.objectContaining({ status: 'cancelled' }),
    );
    expect(calls.some((c) => c[0] === 'insert')).toBe(true);
    expect(cache.bumpCompanyVersion).toHaveBeenCalledWith('c1');
    expect(remaining()).toBe(0);
  });

  it('keeps the stock of an order paid in time, dropping only the deadline', async () => {
    const { db, sets, remaining } = fakeDb([
      [{ orderId: 'o1', companyId: 'c1' }],
      [{ status: 'paid' }],
      undefined, // deadline cleared
    ]);
    const { service, cache } = makeService(db);

    await service.sweepExpiredReservations();

    expect(sets()).toEqual([{ expiresAt: null }]);
    expect(cache.bumpCompanyVersion).not.toHaveBeenCalled();
    expect(remaining()).toBe(0);
  });

  it('leaves an unpaid-status order alone once money has come in', async () => {
    const { db, sets } = fakeDb([
      [{ orderId: 'o1', companyId: 'c1' }],
      [{ status: 'pending_payment' }],
      [{ id: 'p1' }], // a succeeded payment exists
      undefined,
    ]);
    const { service } = makeService(db);

    await service.sweepExpiredReservations();

    expect(sets()).toEqual([{ expiresAt: null }]);
  });
});

describe('reinstateExpiredOrderInTx', () => {
  it('brings back an auto-cancelled order and reports what sold out', async () => {
    const { db, sets } = fakeDb([
      [{ status: 'cancelled', orderNumber: 'SC-1', storeId: 's1' }],
      [{ id: 'r1' }], // it has an expired hold
      [{ locationId: 'l1', productVariantId: 'v1', quantity: 2 }],
      [], // reserveForOrderInTx: no live reservation
      [], // guarded UPDATE matched nothing
      [{ available: 0, reserved: 0, safetyStock: 0 }],
      undefined, // order back to pending_payment
      undefined, // order event
    ]);
    const { service } = makeService(db);

    const res = await service.reinstateExpiredOrderInTx(db, 'c1', 'o1');

    expect(res).toEqual({
      reinstated: true,
      orderNumber: 'SC-1',
      storeId: 's1',
      shortfalls: [{ variantId: 'v1', quantity: 2 }],
    });
    expect(sets()).toContainEqual(
      expect.objectContaining({ status: 'pending_payment' }),
    );
  });

  it('leaves an order a person cancelled alone', async () => {
    const { db, sets } = fakeDb([
      [{ status: 'cancelled', orderNumber: 'SC-1', storeId: 's1' }],
      [], // no expired hold: cancelled by hand
    ]);
    const { service } = makeService(db);

    const res = await service.reinstateExpiredOrderInTx(db, 'c1', 'o1');

    expect(res.reinstated).toBe(false);
    expect(sets()).toEqual([]);
  });

  it('does nothing for an order that is not cancelled', async () => {
    const { db } = fakeDb([[{ status: 'pending_payment' }]]);
    const { service } = makeService(db);

    const res = await service.reinstateExpiredOrderInTx(db, 'c1', 'o1');

    expect(res.reinstated).toBe(false);
  });
});

describe('reReserveExpiredInTx', () => {
  it('throws in strict mode when a held item has sold out', async () => {
    const { db } = fakeDb([
      [{ locationId: 'l1', productVariantId: 'v1', quantity: 2 }],
      [],
      [],
      [{ available: 1, reserved: 0, safetyStock: 0 }],
    ]);
    const { service } = makeService(db);

    await expect(
      service.reReserveExpiredInTx(db, 'c1', 'o1', { strict: true }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
