/**
 * Store-to-store transfers against a real database (docs/transfers/plan.md,
 * phase 3). Two stores of one company each have their own variants, so a
 * line has to land as the destination store's variant:
 * - with no match, dispatch copies the product there as a Draft (new SKU
 *   with the store's code, barcode and options kept) and links the two;
 * - the next transfer finds that link, either way round;
 * - a variant there with the same barcode matches without a link;
 * - receiving puts the stock on the destination store's variant, never the
 *   origin's, and the person receiving must work in that store.
 */
import { randomUUID } from 'crypto';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { InventoryTransfersService } from 'src/domains/commerce/inventory/services/inventory-transfers.service';
import { TransferStoreMatchingService } from 'src/domains/commerce/inventory/services/transfer-store-matching.service';
import { InventoryStockService } from 'src/domains/commerce/inventory/services/inventory-stock.service';
import { InventoryLedgerService } from 'src/domains/commerce/inventory/services/inventory-ledger.service';
import { LocationAccessService } from 'src/domains/iam/location-access/location-access.service';
import { closePool, getPool } from './harness';
import {
  cleanupTenants,
  E2E_MARKER,
  seedTwoTenants,
  TwoTenants,
} from './fixtures';

const BROWSER = 'Mozilla/5.0';

describe('store-to-store transfers', () => {
  let pool: Pool;
  let service: InventoryTransfersService;
  let t: TwoTenants;

  const homeStore = randomUUID();
  const sereneStore = randomUUID();
  const homeWarehouse = randomUUID();
  const sereneShop = randomUUID();
  const throw_ = randomUUID();
  const green = randomUUID();
  const cream = randomUUID();
  const lamp = randomUUID();
  const lampHome = randomUUID();
  const lampSerene = randomUUID();
  const lampSereneProduct = randomUUID();
  const sizeOption = randomUUID();

  const manager = () => ({
    id: t.a.userId,
    companyId: t.a.companyId,
    firstName: 'Amaka',
    permissions: [
      'locations.all',
      'inventory.transfers.dispatch',
      'inventory.transfers.receive',
      'inventory.transfers.resolve',
    ],
  });
  const as = (user: any, userAgent = BROWSER) =>
    ({ user, userAgent, ip: '127.0.0.1' }) as any;

  const stock = async (locationId: string, variantId: string) => {
    const { rows } = await pool.query(
      `SELECT available FROM inventory_items WHERE location_id = $1 AND product_variant_id = $2`,
      [locationId, variantId],
    );
    return Number(rows[0]?.available ?? 0);
  };

  const setStock = (
    storeId: string,
    locationId: string,
    variantId: string,
    qty: number,
  ) =>
    pool.query(
      `INSERT INTO inventory_items (id, company_id, store_id, product_variant_id, location_id, available, reserved, safety_stock)
       VALUES ($1, $2, $3, $4, $5, $6, 0, 0)
       ON CONFLICT (store_id, product_variant_id, location_id) DO UPDATE SET available = EXCLUDED.available`,
      [randomUUID(), t.a.companyId, storeId, variantId, locationId, qty],
    );

  const workIn = (storeId: string) =>
    pool.query(
      `INSERT INTO user_store_access (id, user_id, store_id, is_active)
       VALUES ($1, $2, $3, true) ON CONFLICT DO NOTHING`,
      [randomUUID(), t.a.userId, storeId],
    );

  const cleanup = async () => {
    const companies = `(SELECT id FROM companies WHERE name LIKE $1)`;
    await pool.query(
      `DELETE FROM inventory_movements WHERE company_id IN ${companies}`,
      [`${E2E_MARKER}-%`],
    );
    await pool.query(
      `DELETE FROM inventory_transfers WHERE company_id IN ${companies}`,
      [`${E2E_MARKER}-%`],
    );
    await pool.query(
      `DELETE FROM variant_links WHERE company_id IN ${companies}`,
      [`${E2E_MARKER}-%`],
    );
    await cleanupTenants(pool);
  };

  beforeAll(async () => {
    pool = getPool();
    await cleanup();
    const db = drizzle(pool, { schema });
    const cache = {
      getOrSetVersioned: (_c: string, _k: unknown, fn: () => unknown) => fn(),
      bumpCompanyVersion: async () => undefined,
    };
    const audit = { logAction: async () => undefined };
    const ledger = new InventoryLedgerService(db as any);
    const stockService = Reflect.construct(InventoryStockService, [
      db,
      cache,
      audit,
      {},
      ledger,
    ]);
    service = Reflect.construct(InventoryTransfersService, [
      db,
      cache,
      audit,
      {},
      stockService,
      ledger,
      new LocationAccessService(db as any),
      new TransferStoreMatchingService(db as any),
    ]) as InventoryTransfersService;

    t = await seedTwoTenants(pool);
    const c = t.a.companyId;
    await pool.query(
      `INSERT INTO stores (id, company_id, name, slug, default_currency)
       VALUES ($1, $3, 'LSA Home', $4, 'NGN'), ($2, $3, 'Serene', $5, 'NGN')`,
      [
        homeStore,
        sereneStore,
        c,
        `lsa-home-${homeStore.slice(0, 8)}`,
        `serene-${sereneStore.slice(0, 8)}`,
      ],
    );
    await pool.query(
      `INSERT INTO inventory_locations (id, company_id, store_id, name)
       VALUES ($1, $3, $4, 'Home warehouse'), ($2, $3, $5, 'Serene shop')`,
      [homeWarehouse, sereneShop, c, homeStore, sereneStore],
    );

    // A throw with sizes in LSA Home only: no twin in Serene.
    await pool.query(
      `INSERT INTO products (id, company_id, store_id, name, slug, product_type, status, description)
       VALUES ($1, $2, $3, 'Wallace Throw', $4, 'variable', 'active', 'Soft wool')`,
      [throw_, c, homeStore, `wallace-throw-${throw_.slice(0, 8)}`],
    );
    await pool.query(
      `INSERT INTO product_options (id, company_id, product_id, name, position)
       VALUES ($1, $2, $3, 'Colour', 1)`,
      [sizeOption, c, throw_],
    );
    await pool.query(
      `INSERT INTO product_option_values (id, company_id, product_option_id, value, position)
       VALUES ($1, $3, $4, 'Green', 1), ($2, $3, $4, 'Cream', 2)`,
      [randomUUID(), randomUUID(), c, sizeOption],
    );
    await pool.query(
      `INSERT INTO product_variants (id, company_id, store_id, product_id, title, sku, barcode, option1, regular_price)
       VALUES ($1, $3, $4, $5, 'Green', $6, '5012345678900', 'Green', 30000),
              ($2, $3, $4, $5, 'Cream', $7, NULL, 'Cream', 32000)`,
      [
        green,
        cream,
        c,
        homeStore,
        throw_,
        `WT-GRN-${green.slice(0, 4)}`,
        `WT-CRM-${cream.slice(0, 4)}`,
      ],
    );

    // A lamp both stores stock, with the same barcode and no link yet.
    await pool.query(
      `INSERT INTO products (id, company_id, store_id, name, slug)
       VALUES ($1, $3, $4, 'Arc Lamp', $6), ($2, $3, $5, 'Arc lamp (Serene)', $7)`,
      [
        lamp,
        lampSereneProduct,
        c,
        homeStore,
        sereneStore,
        `arc-lamp-${lamp.slice(0, 8)}`,
        `arc-lamp-serene-${lamp.slice(0, 8)}`,
      ],
    );
    await pool.query(
      `INSERT INTO product_variants (id, company_id, store_id, product_id, sku, barcode, regular_price)
       VALUES ($1, $3, $4, $6, $8, '4006381333931', 45000),
              ($2, $3, $5, $7, $9, '4006381333931', 45000)`,
      [
        lampHome,
        lampSerene,
        c,
        homeStore,
        sereneStore,
        lamp,
        lampSereneProduct,
        `LAMP-H-${lamp.slice(0, 4)}`,
        `LAMP-S-${lamp.slice(0, 4)}`,
      ],
    );
    await setStock(homeStore, homeWarehouse, green, 10);
    await setStock(homeStore, homeWarehouse, cream, 10);
    await setStock(homeStore, homeWarehouse, lampHome, 5);
    await setStock(sereneStore, sereneShop, lampSerene, 0);
  });

  afterAll(async () => {
    await cleanup();
    await closePool();
  });

  it("lists every store's locations as places, whoever is asking", async () => {
    // No store access needed: a Sales Lead in one store can request from
    // another, and the people there accept and dispatch.
    const places = await service.listTransferPlaces(t.a.companyId);
    const ours = places.filter((p) =>
      ([homeWarehouse, sereneShop] as string[]).includes(p.id),
    );
    expect(ours).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: homeWarehouse, storeName: 'LSA Home' }),
        expect.objectContaining({ id: sereneShop, storeName: 'Serene' }),
      ]),
    );
    expect(places.every((p) => p.storeId)).toBe(true);
  });

  it('copies an unmatched product into the other store as a Draft at dispatch, and receives onto it', async () => {
    await workIn(homeStore);
    await workIn(sereneStore);

    const created = await service.createTransfer(
      t.a.companyId,
      {
        fromLocationId: homeWarehouse,
        toLocationId: sereneShop,
        items: [
          { productVariantId: green, quantity: 3 },
          { productVariantId: cream, quantity: 2 },
        ],
      },
      manager() as any,
    );
    // No twin in Serene: nothing matched until dispatch.
    expect(created.items.every((l: any) => l.toVariantId === null)).toBe(true);

    let after: any = await service.dispatchTransfer(
      t.a.companyId,
      created.id,
      {},
      as(manager()),
    );
    expect(await stock(homeWarehouse, green)).toBe(7);

    const lines = after.items;
    expect(lines.every((l: any) => l.toVariantId && l.toVariantCreated)).toBe(
      true,
    );
    const greenLine = lines.find((l: any) => l.productVariantId === green);

    // One Draft product in Serene, both variants on it, new SKUs, the
    // barcode and option values kept, and the option and its values.
    const { rows: copies } = await pool.query(
      `SELECT p.id, p.status, p.store_id, p.name, p.description, v.sku, v.barcode, v.option1, v.regular_price
         FROM product_variants v JOIN products p ON p.id = v.product_id
        WHERE v.id = ANY($1) ORDER BY v.option1`,
      [lines.map((l: any) => l.toVariantId)],
    );
    expect(new Set(copies.map((r) => r.id)).size).toBe(1);
    expect(copies[0]).toMatchObject({
      status: 'draft',
      store_id: sereneStore,
      name: 'Wallace Throw',
      description: 'Soft wool',
    });
    const greenCopy = copies.find((r) => r.option1 === 'Green')!;
    expect(greenCopy.sku).toBe(`WT-GRN-${green.slice(0, 4)}-SER`);
    expect(greenCopy.barcode).toBe('5012345678900');
    expect(Number(greenCopy.regular_price)).toBe(30000);
    const { rows: values } = await pool.query(
      `SELECT ov.value FROM product_option_values ov
         JOIN product_options o ON o.id = ov.product_option_id
        WHERE o.product_id = $1 ORDER BY ov.value`,
      [copies[0].id],
    );
    expect(values.map((v) => v.value)).toEqual(['Cream', 'Green']);

    // Listed at Serene's location at 0, and the stock lands there on
    // receipt: on Serene's variant, never LSA Home's.
    expect(await stock(sereneShop, greenLine.toVariantId)).toBe(0);
    after = await service.receiveTransfer(
      t.a.companyId,
      created.id,
      {
        items: lines.map((l: any) => ({
          productVariantId: l.productVariantId,
          received: l.quantityDispatched,
        })),
      },
      as(manager()),
    );
    expect(after.status).toBe('completed');
    expect(await stock(sereneShop, greenLine.toVariantId)).toBe(3);
    expect(await stock(sereneShop, green)).toBe(0);
    expect(after.crossStore).toBe(true);
    expect(after.toStoreName).toBe('Serene');
    expect(greenLine.toVariant).toMatchObject({ productStatus: 'draft' });

    // The next transfer finds the copy through its link…
    const again = await service.matchForStores(
      t.a.companyId,
      homeWarehouse,
      sereneShop,
      [green],
    );
    expect(again.lines[0].match).toMatchObject({
      id: greenLine.toVariantId,
      how: 'linked',
    });
    // …and so does one coming back the other way.
    const back = await service.matchForStores(
      t.a.companyId,
      sereneShop,
      homeWarehouse,
      [greenLine.toVariantId],
    );
    expect(back.lines[0].match).toMatchObject({ id: green, how: 'linked' });
  });

  it('matches by barcode, without copying anything', async () => {
    const match = await service.matchForStores(
      t.a.companyId,
      homeWarehouse,
      sereneShop,
      [lampHome],
    );
    expect(match.crossStore).toBe(true);
    expect(match.lines[0].match).toMatchObject({
      id: lampSerene,
      how: 'barcode',
    });

    const created = await service.createTransfer(
      t.a.companyId,
      {
        fromLocationId: homeWarehouse,
        toLocationId: sereneShop,
        items: [{ productVariantId: lampHome, quantity: 2 }],
      },
      manager() as any,
    );
    expect(created.items[0].toVariantId).toBe(lampSerene);
    await service.dispatchTransfer(
      t.a.companyId,
      created.id,
      { receiveNow: true },
      as(manager()),
    );
    expect(await stock(sereneShop, lampSerene)).toBe(2);
    expect(await stock(homeWarehouse, lampHome)).toBe(3);
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM products WHERE store_id = $1 AND name ILIKE 'Arc%'`,
      [sereneStore],
    );
    expect(rows[0].n).toBe(1);
  });

  it("refuses a picked variant from the wrong store, and a receiver who doesn't work in the store", async () => {
    await expect(
      service.createTransfer(
        t.a.companyId,
        {
          fromLocationId: homeWarehouse,
          toLocationId: sereneShop,
          items: [
            { productVariantId: lampHome, quantity: 1, toVariantId: green },
          ],
        },
        manager() as any,
      ),
    ).rejects.toThrow(BadRequestException);

    const created = await service.createTransfer(
      t.a.companyId,
      {
        fromLocationId: homeWarehouse,
        toLocationId: sereneShop,
        items: [{ productVariantId: lampHome, quantity: 1 }],
      },
      manager() as any,
    );
    await service.dispatchTransfer(
      t.a.companyId,
      created.id,
      {},
      as(manager()),
    );
    await pool.query(
      `DELETE FROM user_store_access WHERE user_id = $1 AND store_id = $2`,
      [t.a.userId, sereneStore],
    );
    await expect(
      service.receiveTransfer(
        t.a.companyId,
        created.id,
        { items: [{ productVariantId: lampHome, received: 1 }] },
        as(manager()),
      ),
    ).rejects.toThrow(ForbiddenException);
    // The Expo app is told apart by its User-Agent and isn't held to it.
    const done = await service.receiveTransfer(
      t.a.companyId,
      created.id,
      { items: [{ productVariantId: lampHome, received: 1 }] },
      as(manager(), 'okhttp/4.12'),
    );
    expect(done.status).toBe('completed');
  });
});
