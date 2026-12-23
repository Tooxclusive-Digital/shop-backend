import { BadRequestException } from '@nestjs/common';
import { StoresService } from '../stores.service';
import {
  companySubscriptions,
  inventoryLocations,
  invoiceSeries,
  stores,
  storeDomains,
  storefrontOverrides,
} from 'src/infrastructure/drizzle/schema';

/**
 * A store made from Settings → Stores has to come out as usable as the
 * one setup makes: somewhere to hold stock, a draft site to build, and
 * its address. It used to get none of the three.
 *
 * The query builder is stubbed: what's tested is what gets written, not
 * that Drizzle composes SQL.
 */
describe('StoresService.createStore provisioning', () => {
  const chain = (rows: unknown[]) => {
    const c: Record<string, unknown> = {};
    for (const m of ['from', 'where', 'limit', 'innerJoin', 'orderBy']) {
      c[m] = () => c;
    }
    c.execute = async () => rows;
    return c;
  };

  const make = (
    opts: {
      domainTaken?: boolean;
      /** Answers for the transaction's lookups, in order (base, theme...). */
      txSelects?: unknown[][];
      /** Invoice prefixes the company's series already use. */
      invoicePrefixes?: string[];
    } = {},
  ) => {
    const inserted: Array<{ table: unknown; values: any }> = [];
    const updated: Array<{ table: unknown; values: any }> = [];

    const tx = {
      // the company's invoice prefixes; otherwise the default base and
      // theme lookups
      select: () => ({
        from: (table: unknown) =>
          table === invoiceSeries
            ? chain(
                (opts.invoicePrefixes ?? ['INV-']).map((prefix) => ({
                  prefix,
                })),
              )
            : chain(
                opts.txSelects
                  ? (opts.txSelects.shift() ?? [])
                  : [{ id: 'default-id', key: 'adire' }],
              ),
      }),
      insert: (table: unknown) => {
        const c: Record<string, any> = {};
        c.values = (values: any) => {
          inserted.push({ table, values });
          return c;
        };
        c.onConflictDoNothing = () => c;
        c.returning = () => c;
        c.execute = async () => [
          { id: 'store-1', name: 'Shop 2', slug: 'shop-2' },
        ];
        return c;
      },
      update: (table: unknown) => ({
        set: (values: any) => {
          updated.push({ table, values });
          return { where: () => ({ execute: async () => [] }) };
        },
      }),
    };

    const selects = [
      [], // slug is free
      opts.domainTaken ? [{ id: 'dom-9' }] : [], // address check
    ];
    const db = {
      select: () => chain(selects.shift() ?? []),
      transaction: async (cb: (t: typeof tx) => unknown) => cb(tx),
    };

    const svc = Object.create(StoresService.prototype) as StoresService;
    Object.assign(svc, {
      db,
      cache: { bumpCompanyVersion: jest.fn() },
      auditService: { logAction: jest.fn() },
      aws: {},
      subscriptions: { getWithPlan: async () => null },
    });
    return { svc, inserted, updated };
  };

  const payload = {
    name: 'Shop 2',
    slug: 'shop-2',
    storeEmail: 'shop@example.com',
  };

  it('creates a warehouse, a draft site and the primary domain', async () => {
    const { svc, inserted } = make();

    await svc.createStore('co-1', {
      ...payload,
      domain: 'https://www.Shop-Two.salescenta.com/',
    });

    const of = (table: unknown) =>
      inserted.filter((i) => i.table === table).map((i) => i.values);

    expect(of(inventoryLocations)).toEqual([
      expect.objectContaining({
        companyId: 'co-1',
        storeId: 'store-1',
        type: 'warehouse',
        isDefault: true,
      }),
    ]);
    expect(of(storefrontOverrides)).toEqual([
      expect.objectContaining({
        storeId: 'store-1',
        status: 'draft',
        baseId: 'default-id',
        themeId: 'default-id',
      }),
    ]);
    expect(of(storeDomains)).toEqual([
      {
        storeId: 'store-1',
        domain: 'shop-two.salescenta.com',
        isPrimary: true,
      },
    ]);
  });

  it('still provisions a store created without an address', async () => {
    const { svc, inserted } = make();

    await svc.createStore('co-1', payload);

    const tables = inserted.map((i) => i.table);
    expect(tables).toContain(inventoryLocations);
    expect(tables).toContain(storefrontOverrides);
    expect(tables).not.toContain(storeDomains);
  });

  it('refuses one of SalesCenta’s own addresses before writing', async () => {
    const { svc, inserted } = make();

    await expect(
      svc.createStore('co-1', { ...payload, domain: 'admin.salescenta.com' }),
    ).rejects.toThrow(BadRequestException);
    expect(inserted).toHaveLength(0);
  });

  it('refuses an address another store already has', async () => {
    const { svc, inserted } = make({ domainTaken: true });

    await expect(
      svc.createStore('co-1', { ...payload, domain: 'taken.salescenta.com' }),
    ).rejects.toThrow('taken.salescenta.com is already taken');
    expect(inserted).toHaveLength(0);
  });

  it('marks a store that takes bookings, and the company flag follows', async () => {
    const { svc, inserted, updated } = make();

    await svc.createStore('co-1', { ...payload, takesBookings: true });

    expect(inserted.find((i) => i.table === stores)?.values).toMatchObject({
      bookingsEnabled: true,
    });
    expect(updated).toEqual([
      {
        table: companySubscriptions,
        values: expect.objectContaining({ bookingsEnabled: true }),
      },
    ]);
  });

  it('leaves bookings off for a store that does not take them', async () => {
    const { svc, inserted, updated } = make();

    await svc.createStore('co-1', payload);

    expect(inserted.find((i) => i.table === stores)?.values).toMatchObject({
      bookingsEnabled: false,
    });
    expect(updated).toEqual([]);
  });

  it('starts a store that takes bookings on Calla once it is released', async () => {
    const { svc, inserted } = make({
      txSelects: [[{ id: 'base-id' }], [{ id: 'calla-id' }]],
    });

    await svc.createStore('co-1', { ...payload, takesBookings: true });

    expect(
      inserted.find((i) => i.table === storefrontOverrides)?.values,
    ).toMatchObject({ baseId: 'base-id', themeId: 'calla-id' });
  });

  it('numbers its invoices under its own store code', async () => {
    const { svc, inserted } = make();

    await svc.createStore('co-1', payload);

    expect(
      inserted.find((i) => i.table === invoiceSeries)?.values,
    ).toMatchObject({ storeId: 'store-1', prefix: 'INV-SHO-', nextNumber: 1 });
  });

  it('adds a digit when another store already has the code', async () => {
    const { svc, inserted } = make({
      invoicePrefixes: ['INV-', 'INV-SHO-', 'inv-sho2-'],
    });

    await svc.createStore('co-1', payload);

    expect(
      inserted.find((i) => i.table === invoiceSeries)?.values,
    ).toMatchObject({ prefix: 'INV-SHO3-' });
  });

  it('falls back to the default theme while Calla is not released', async () => {
    const { svc, inserted } = make({
      txSelects: [[{ id: 'base-id' }], [], [{ id: 'adire-id', key: 'adire' }]],
    });

    await svc.createStore('co-1', { ...payload, takesBookings: true });

    expect(
      inserted.find((i) => i.table === storefrontOverrides)?.values,
    ).toMatchObject({ themeId: 'adire-id' });
  });

  it.each([
    ['Adire', ['modave', 'adire'], 'adire-id'],
    ['Modave where Adire has not been added', ['modave'], 'modave-id'],
  ])('starts a store on %s', async (_, keys, themeId) => {
    const { svc, inserted } = make({
      txSelects: [
        [{ id: 'base-id' }],
        keys.map((key) => ({ id: `${key}-id`, key })),
      ],
    });

    await svc.createStore('co-1', payload);

    expect(
      inserted.find((i) => i.table === storefrontOverrides)?.values,
    ).toMatchObject({ themeId });
  });
});
