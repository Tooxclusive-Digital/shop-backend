import { BadRequestException } from '@nestjs/common';
import { OrdersService } from '../orders.service';
import {
  companySubscriptions,
  inventoryLocations,
  orders,
} from 'src/infrastructure/drizzle/schema';

/**
 * Enterprise accounts send orders through dispatch; a store can let its
 * staff fulfil directly when the order's origin has the stock. The order
 * page asks getFulfilmentOptions which it may offer.
 *
 * The query builder is stubbed: what's tested is the decision, with the
 * stock check (reserveForDirectFulfilmentInTx) replaced per test.
 */
describe('OrdersService direct fulfilment', () => {
  const make = (opts: {
    plan: string;
    storeAllows: boolean;
    status?: string;
    origin?: string | null;
  }) => {
    const order = {
      id: 'order-1',
      companyId: 'co-1',
      storeId: 'store-1',
      status: opts.status ?? 'paid',
      orderNumber: 'ORD-000001',
      originInventoryLocationId:
        opts.origin === undefined ? 'loc-lekki' : opts.origin,
    };

    const chain = (rows: unknown[]) => {
      const c: Record<string, unknown> = {};
      for (const m of ['where', 'for', 'limit', 'innerJoin']) c[m] = () => c;
      c.execute = async () => rows;
      return c;
    };

    const select = (fields?: Record<string, unknown>) => ({
      from: (table: unknown) => {
        if (table === companySubscriptions)
          return chain([{ planName: opts.plan }]);
        if (table === inventoryLocations) return chain([{ name: ' Lekki ' }]);
        // orders: the store flag query selects { enabled }, the rest the row
        if (table === orders && fields && 'enabled' in fields) {
          return chain([{ enabled: opts.storeAllows }]);
        }
        return chain([order]);
      },
    });

    const tx = { select };
    const db = {
      select,
      transaction: async (cb: (t: typeof tx) => unknown) => cb(tx),
    };

    const fulfil = jest.fn().mockResolvedValue(undefined);
    const svc = new OrdersService(
      db as never,
      { bumpCompanyVersion: jest.fn() } as never, // cache
      { fulfillOrderReservationsInTx: fulfil } as never, // stock
      {} as never, // ledger
      {} as never, // zohoBooks
      {} as never, // notifications
      {} as never, // payments
      {} as never, // loyalty
      {} as never, // audit
      {} as never, // invoices
      { emit: jest.fn() } as never, // events
      {} as never, // companySettings
    );
    const reserve = jest.fn().mockResolvedValue(undefined);
    (svc as any).reserveForDirectFulfilmentInTx = reserve;
    return { svc, reserve, fulfil };
  };

  describe('fulfillOrder', () => {
    it('keeps Enterprise on dispatch when the store has not allowed direct fulfilment', async () => {
      const { svc, reserve } = make({ plan: 'Enterprise', storeAllows: false });
      await expect(svc.fulfillOrder('co-1', 'order-1')).rejects.toThrow(
        /dispatch workflow/,
      );
      expect(reserve).not.toHaveBeenCalled();
    });
  });

  describe('getFulfilmentOptions', () => {
    it('offers direct fulfilment on other plans, with the stock at the origin', async () => {
      const { svc, reserve } = make({ plan: 'Pro', storeAllows: false });
      await expect(
        svc.getFulfilmentOptions('co-1', 'order-1'),
      ).resolves.toEqual({
        usesDispatch: false,
        directAllowed: true,
        stockAtOrigin: true,
        reason: null,
      });
      expect(reserve).toHaveBeenCalledTimes(1);
    });

    it('offers only dispatch on Enterprise when the store has not allowed direct', async () => {
      const { svc, reserve } = make({ plan: 'Enterprise', storeAllows: false });
      await expect(
        svc.getFulfilmentOptions('co-1', 'order-1'),
      ).resolves.toEqual({
        usesDispatch: true,
        directAllowed: false,
        stockAtOrigin: null,
        reason: null,
      });
      expect(reserve).not.toHaveBeenCalled();
    });

    it('offers both on Enterprise when the store allows it and the origin has stock', async () => {
      const { svc } = make({ plan: 'Enterprise', storeAllows: true });
      await expect(
        svc.getFulfilmentOptions('co-1', 'order-1'),
      ).resolves.toMatchObject({
        usesDispatch: true,
        directAllowed: true,
        stockAtOrigin: true,
      });
    });

    it('says which location is short when the origin lacks the stock', async () => {
      const { svc, reserve } = make({ plan: 'Enterprise', storeAllows: true });
      reserve.mockRejectedValue(
        new BadRequestException('Insufficient stock for selected item'),
      );
      await expect(
        svc.getFulfilmentOptions('co-1', 'order-1'),
      ).resolves.toMatchObject({
        directAllowed: true,
        stockAtOrigin: false,
        reason: 'Not enough stock at Lekki for this order.',
      });
    });

    it('reports no stock when what the order holds is no longer on hand', async () => {
      const { svc, fulfil } = make({ plan: 'Pro', storeAllows: false });
      fulfil.mockRejectedValue(
        new BadRequestException(
          'Dress — S: Lekki has 1, and this order needs 2.',
        ),
      );
      await expect(
        svc.getFulfilmentOptions('co-1', 'order-1'),
      ).resolves.toMatchObject({
        directAllowed: true,
        stockAtOrigin: false,
        reason: 'Not enough stock at Lekki for this order.',
      });
    });

    it('does not check stock for an order that cannot be fulfilled yet', async () => {
      const { svc, reserve } = make({
        plan: 'Pro',
        storeAllows: false,
        status: 'pending_payment',
      });
      await expect(
        svc.getFulfilmentOptions('co-1', 'order-1'),
      ).resolves.toMatchObject({ stockAtOrigin: null });
      expect(reserve).not.toHaveBeenCalled();
    });

    it('passes unexpected errors through rather than reporting no stock', async () => {
      const { svc, reserve } = make({ plan: 'Pro', storeAllows: false });
      reserve.mockRejectedValue(new Error('connection lost'));
      await expect(svc.getFulfilmentOptions('co-1', 'order-1')).rejects.toThrow(
        'connection lost',
      );
    });
  });
});
