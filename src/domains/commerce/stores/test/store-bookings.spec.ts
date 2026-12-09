import { ConflictException, NotFoundException } from '@nestjs/common';
import { StoresService } from '../stores.service';
import {
  companySubscriptions,
  stores,
} from 'src/infrastructure/drizzle/schema';

/**
 * Bookings are switched on and off per store. Off is refused while
 * customers have appointments still to come at that store, and the
 * company-wide flag follows as "any store takes bookings".
 */
describe('StoresService: bookings per store', () => {
  const make = (opts: { store?: boolean | null; upcoming?: number }) => {
    const updates: Array<{ table: unknown; values: any; inTx: boolean }> = [];
    // Every step in order, to show the lock comes before the writes.
    const steps: string[] = [];
    // Selects in order: the store row (or the existence check), then the
    // upcoming-appointments count.
    const selects: unknown[][] = [
      opts.store === null ? [] : [{ bookingsEnabled: opts.store ?? false }],
      [{ count: opts.upcoming ?? 0 }],
    ];
    const chain = (rows: unknown[]) => {
      const c: Record<string, unknown> = {};
      for (const m of ['from', 'where', 'limit']) c[m] = () => c;
      c.for = (strength: string) => {
        steps.push(`lock for ${strength}`);
        return c;
      };
      c.execute = async () => rows;
      return c;
    };
    const handle = (inTx: boolean) => ({
      select: () => chain(inTx ? [] : (selects.shift() ?? [])),
      update: (table: unknown) => ({
        set: (values: any) => {
          updates.push({ table, values, inTx });
          steps.push(table === stores ? 'update store' : 'update company');
          return { where: () => ({ execute: async () => [] }) };
        },
      }),
    });
    const db = {
      ...handle(false),
      transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
        fn(handle(true)),
    };
    const cache = { bumpCompanyVersion: jest.fn() };
    const svc = Object.create(StoresService.prototype) as StoresService;
    Object.assign(svc, { db, cache });
    // The ownership check goes through the cached lookup.
    (svc as any).getStoreById = jest.fn(async () => {
      if (opts.store === null) throw new NotFoundException('Store not found');
      return { id: 'store-1' };
    });
    return { svc, updates, steps, cache };
  };

  it('turns bookings on for the store and keeps the company flag in step', async () => {
    const { svc, updates, cache } = make({ store: false });

    await svc.setBookingsEnabled('co-1', 'store-1', true);

    expect(updates.map((u) => u.table)).toEqual([stores, companySubscriptions]);
    expect(updates[0].values).toMatchObject({ bookingsEnabled: true });
    expect(cache.bumpCompanyVersion).toHaveBeenCalledWith('co-1');
  });

  it('turns bookings off with the company copy in one locked transaction', async () => {
    // Off once left the store off and the company copy on, so the setup
    // checklist kept asking for services. Both writes now commit
    // together, after a lock that queues a second toggle behind this one.
    const { svc, updates, steps } = make({ store: true, upcoming: 0 });
    // Ownership passes via getStoreById, so the first select is the count.
    (svc as any).db.select = () => {
      const c: Record<string, unknown> = {};
      for (const m of ['from', 'where', 'limit']) c[m] = () => c;
      c.execute = async () => [{ count: 0 }];
      return c;
    };

    await svc.setBookingsEnabled('co-1', 'store-1', false);

    expect(steps).toEqual([
      'lock for update',
      'update store',
      'update company',
    ]);
    expect(updates.every((u) => u.inTx)).toBe(true);
    expect(updates[0].values).toMatchObject({ bookingsEnabled: false });
  });

  it('refuses to turn bookings off while appointments are still to come there', async () => {
    const { svc, updates } = make({ store: true, upcoming: 3 });
    // Ownership passes via getStoreById, so the next select is the count.
    (svc as any).db.select = () => {
      const c: Record<string, unknown> = {};
      for (const m of ['from', 'where', 'limit']) c[m] = () => c;
      c.execute = async () => [{ count: 3 }];
      return c;
    };

    await expect(
      svc.setBookingsEnabled('co-1', 'store-1', false),
    ).rejects.toThrow(ConflictException);
    expect(updates).toEqual([]);
  });

  it("refuses a store that isn't the company's", async () => {
    const { svc } = make({ store: null });

    await expect(
      svc.setBookingsEnabled('co-1', 'store-9', true),
    ).rejects.toThrow(NotFoundException);
  });

  it('reports the switch locked, with the reason, while appointments are upcoming', async () => {
    const { svc } = make({ store: true, upcoming: 1 });

    const row = await svc.getBookingsSwitch('co-1', 'store-1');

    expect(row).toMatchObject({
      enabled: true,
      canDisable: false,
      inUseCount: 1,
    });
    expect(row.inUseReason).toContain('1 upcoming appointment at this store.');
  });

  it("doesn't count appointments for a store with bookings off", async () => {
    const { svc } = make({ store: false });

    const row = await svc.getBookingsSwitch('co-1', 'store-1');

    expect(row).toMatchObject({
      enabled: false,
      canDisable: true,
      inUseCount: 0,
    });
  });
});
