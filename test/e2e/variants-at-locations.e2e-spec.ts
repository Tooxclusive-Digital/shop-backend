/**
 * Every variant is listed at every location, against a real database.
 *
 * A location used to hold only what a transfer or stock change had put
 * there, so a new shop looked empty until stock was moved in. Variants now
 * get a row at 0 everywhere, automatically. That makes a 0 row mean two
 * things, so "never held here" reads as Not stocked and stays out of low
 * stock and the reports, where a variant that sold out stays.
 */
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { ProductsService } from 'src/domains/catalog/services/products.service';
import { VariantsService } from 'src/domains/catalog/services/variants.service';
import { InventoryLedgerService } from 'src/domains/commerce/inventory/services/inventory-ledger.service';
import { InventoryLocationsService } from 'src/domains/commerce/inventory/services/inventory-locations.service';
import { InventoryStockService } from 'src/domains/commerce/inventory/services/inventory-stock.service';
import { trackVariantsAtLocations } from 'src/domains/commerce/inventory/stock-rows';
import { InventoryReportService } from 'src/domains/reports/services/inventory-report.service';
import { OperationsReportService } from 'src/domains/reports/services/operations-report.service';
import { closePool, getPool } from './harness';
import { cleanupTenants, E2E_MARKER } from './fixtures';

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7/;
const sku = (variantId: string) => `SKU-${variantId.slice(0, 8)}`;

describe('variants at every location', () => {
  let pool: Pool;
  let db: any;
  let stock: InventoryStockService;
  let locations: InventoryLocationsService;
  let variants: VariantsService;
  let products: ProductsService;
  let operations: OperationsReportService;
  let exports: InventoryReportService;
  let companyId: string;
  let storeId: string;
  let warehouse: string;
  let ikeja: string;
  let closed: string;
  let product: string;
  let black: string;
  let taupe: string;

  const cache = {
    getOrSetVersioned: (_c: string, _k: unknown, fn: () => unknown) => fn(),
    bumpCompanyVersion: async () => undefined,
  };

  const addVariant = async (
    productId: string,
    title: string,
    opts: { active?: boolean; deleted?: boolean } = {},
  ) => {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO product_variants (id, company_id, store_id, product_id, title, sku, regular_price, is_active, deleted_at)
       VALUES ($1, $2, $3, $4, $5, $6, 65000, $7, $8)`,
      [
        id,
        companyId,
        storeId,
        productId,
        title,
        sku(id),
        opts.active ?? true,
        opts.deleted ? new Date() : null,
      ],
    );
    return id;
  };

  const addProduct = async (
    name: string,
    opts: { type?: string; deleted?: boolean } = {},
  ) => {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO products (id, company_id, store_id, name, slug, product_type, deleted_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        companyId,
        storeId,
        name,
        `${name}-${id.slice(0, 6)}`.toLowerCase().replace(/ /g, '-'),
        opts.type ?? 'simple',
        opts.deleted ? new Date() : null,
      ],
    );
    return id;
  };

  const setRow = async (
    locationId: string,
    variantId: string,
    available: number,
    extra: { reserved?: number; safetyStock?: number } = {},
  ) => {
    await pool.query(
      `INSERT INTO inventory_items (id, company_id, store_id, location_id, product_variant_id, available, reserved, safety_stock)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (store_id, product_variant_id, location_id)
       DO UPDATE SET available = $6, reserved = $7, safety_stock = $8`,
      [
        randomUUID(),
        companyId,
        storeId,
        locationId,
        variantId,
        available,
        extra.reserved ?? 0,
        extra.safetyStock ?? 0,
      ],
    );
  };

  const addMovement = async (
    locationId: string,
    variantId: string,
    deltaAvailable: number,
  ) => {
    await pool.query(
      `INSERT INTO inventory_movements (id, company_id, store_id, location_id, product_variant_id, delta_available, type)
       VALUES ($1, $2, $3, $4, $5, $6, 'adjustment')`,
      [randomUUID(), companyId, storeId, locationId, variantId, deltaAvailable],
    );
  };

  const rowsAt = async (locationId: string) =>
    (
      await pool.query(
        `SELECT id, product_variant_id, available, reserved, safety_stock
         FROM inventory_items WHERE location_id = $1`,
        [locationId],
      )
    ).rows;

  const variantsAt = async (locationId: string) =>
    (await rowsAt(locationId)).map((r) => r.product_variant_id).sort();

  const overview = async (locationId: string) => {
    const rows = await stock.getInventoryOverview(companyId, {
      storeId,
      locationId,
      limit: 1000,
    });
    return new Map(rows.map((r) => [r.variantId, r]));
  };

  const movements = async (variantId: string) =>
    (
      await pool.query(
        `SELECT type, delta_available, note FROM inventory_movements
         WHERE product_variant_id = $1 ORDER BY created_at`,
        [variantId],
      )
    ).rows;

  beforeAll(async () => {
    pool = getPool();
    await cleanupTenants(pool);
    db = drizzle(pool, { schema });

    const ledger = new InventoryLedgerService(db);
    stock = new InventoryStockService(
      db,
      cache as any,
      {} as any,
      {} as any,
      ledger,
    );
    locations = new InventoryLocationsService(db, cache as any, {} as any);
    operations = new OperationsReportService(db);
    exports = new InventoryReportService(db, {} as any);
    jest
      .spyOn(exports as any, 'uploadCsvExcel')
      .mockImplementation(async (rows: unknown) => rows);

    // Built by hand like the other e2e suites: these only need the
    // database, the cache and the stock service for what's under test.
    const companySettings = {
      isPluginEnabled: async () => false,
      markOnboardingStep: async () => undefined,
    };
    variants = Object.assign(Object.create(VariantsService.prototype), {
      db,
      cache,
      companySettings,
    });
    products = Object.assign(Object.create(ProductsService.prototype), {
      db,
      cache,
      companySettings,
      inventoryService: stock,
    });

    companyId = randomUUID();
    const name = `${E2E_MARKER}-all-locations-${randomUUID().slice(0, 8)}`;
    await pool.query(
      `INSERT INTO companies (id, name, slug, is_active) VALUES ($1, $2, $2, true)`,
      [companyId, name],
    );
  });

  beforeEach(async () => {
    storeId = randomUUID();
    warehouse = randomUUID();
    ikeja = randomUUID();
    closed = randomUUID();

    await pool.query(
      `INSERT INTO stores (id, company_id, name, slug, default_currency)
       VALUES ($1, $2, 'Ivory Lane', $3, 'NGN')`,
      [storeId, companyId, `store-${storeId}`],
    );
    await pool.query(
      `INSERT INTO inventory_locations (id, company_id, store_id, name, type, is_default, is_active)
       VALUES ($1, $4, $5, 'Warehouse', 'warehouse', true, true),
              ($2, $4, $5, 'Ikeja', 'store', false, true),
              ($3, $4, $5, 'Closed', 'store', false, false)`,
      [warehouse, ikeja, closed, companyId, storeId],
    );

    product = await addProduct('Towel Set');
    black = await addVariant(product, 'Black');
    taupe = await addVariant(product, 'Taupe');
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM companies WHERE id = $1`, [companyId]);
    await cleanupTenants(pool);
    await closePool();
  });

  describe('listing variants at locations', () => {
    it('lists live variants at a new location at 0, and nothing else', async () => {
      const bundle = await addProduct('Gift Box', { type: 'bundle' });
      const bundleVariant = await addVariant(bundle, 'Default');
      const inactive = await addVariant(product, 'Grey', { active: false });
      const deleted = await addVariant(product, 'Red', { deleted: true });
      const gone = await addProduct('Old Towel', { deleted: true });
      const onDeletedProduct = await addVariant(gone, 'Default');

      const lekki = await locations.createLocation(companyId, {
        storeId,
        name: 'Lekki',
        type: 'store',
      } as any);

      const rows = await rowsAt(lekki.id);
      expect(rows.map((r) => r.product_variant_id).sort()).toEqual(
        [black, taupe].sort(),
      );
      for (const row of rows) {
        expect(row).toMatchObject({
          available: 0,
          reserved: 0,
          safety_stock: 0,
        });
        expect(row.id).toMatch(UUID_V7);
      }
      for (const skipped of [
        bundleVariant,
        inactive,
        deleted,
        onDeletedProduct,
      ]) {
        expect(rows.map((r) => r.product_variant_id)).not.toContain(skipped);
      }
    });

    it('leaves stock already there alone, and can run twice', async () => {
      await setRow(warehouse, black, 7, { reserved: 1, safetyStock: 2 });

      await trackVariantsAtLocations(db, { companyId, storeId });
      await trackVariantsAtLocations(db, { companyId, storeId });

      const rows = await rowsAt(warehouse);
      expect(rows).toHaveLength(2);
      expect(rows.find((r) => r.product_variant_id === black)).toMatchObject({
        available: 7,
        reserved: 1,
        safety_stock: 2,
      });
      expect(await variantsAt(closed)).toEqual([]);
    });

    it('keeps stores apart', async () => {
      const otherStore = storeId;
      const otherWarehouse = warehouse;
      storeId = randomUUID();
      await pool.query(
        `INSERT INTO stores (id, company_id, name, slug, default_currency)
         VALUES ($1, $2, 'Second', $3, 'NGN')`,
        [storeId, companyId, `store-${storeId}`],
      );
      const second = await addProduct('Second Towel');
      const secondVariant = await addVariant(second, 'Default');

      await trackVariantsAtLocations(db, { companyId, storeId: otherStore });

      expect(await variantsAt(otherWarehouse)).toEqual([black, taupe].sort());
      expect(await variantsAt(otherWarehouse)).not.toContain(secondVariant);
    });

    it('picks up variants added while a location was off', async () => {
      const added = await addVariant(product, 'Grey');

      await locations.updateLocation(companyId, closed, {
        isActive: true,
      } as any);

      expect(await variantsAt(closed)).toEqual([black, taupe, added].sort());
    });

    it('leaves a location alone when it stays off', async () => {
      await locations.updateLocation(companyId, closed, {
        name: 'Still closed',
      } as any);

      expect(await variantsAt(closed)).toEqual([]);
    });

    it('lists a new variant at every open location', async () => {
      const created = await variants.createVariant(companyId, product, {
        storeId,
        title: 'Grey',
        regularPrice: '65000',
      } as any);

      expect(await variantsAt(warehouse)).toEqual([created.id]);
      expect(await variantsAt(ikeja)).toEqual([created.id]);
      expect(await variantsAt(closed)).toEqual([]);
    });

    it('lists generated variants at every open location', async () => {
      const option = randomUUID();
      const shirt = await addProduct('Shirt', { type: 'variable' });
      await pool.query(
        `INSERT INTO product_options (id, company_id, product_id, name, position)
         VALUES ($1, $2, $3, 'Size', 1)`,
        [option, companyId, shirt],
      );
      await pool.query(
        `INSERT INTO product_option_values (id, company_id, product_option_id, value, position)
         VALUES ($1, $3, $4, 'S', 1), ($2, $3, $4, 'M', 2)`,
        [randomUUID(), randomUUID(), companyId, option],
      );

      const generated = await variants.generateVariantsForProduct(
        companyId,
        shirt,
      );

      expect(generated).toHaveLength(2);
      const ids = generated.map((v) => v.id).sort();
      expect(await variantsAt(ikeja)).toEqual(ids);
      expect(await variantsAt(warehouse)).toEqual(ids);
    });

    it('lists a new simple product everywhere, with its stock at the warehouse', async () => {
      const created = await products.createProduct(companyId, {
        storeId,
        name: 'Bath Mat',
        productType: 'simple',
        regularPrice: '20000',
        stockQuantity: '5',
      } as any);

      const [row] = await rowsAt(warehouse);
      expect(row).toMatchObject({ available: 5 });
      expect(await rowsAt(ikeja)).toEqual([
        expect.objectContaining({
          product_variant_id: row.product_variant_id,
          available: 0,
        }),
      ]);
      expect(created).toBeTruthy();
    });
  });

  describe('Not stocked', () => {
    beforeEach(async () => {
      await trackVariantsAtLocations(db, { companyId, storeId });
    });

    it('tells never held from sold out', async () => {
      // Black had stock at Ikeja and sold out; Taupe never went there.
      await addMovement(ikeja, black, 3);
      await addMovement(ikeja, black, -3);

      const rows = await overview(ikeja);

      expect(rows.get(taupe)).toMatchObject({
        notStocked: true,
        lowStock: false,
      });
      expect(rows.get(black)).toMatchObject({
        notStocked: false,
        lowStock: true,
      });
    });

    it('counts a sale from stock loaded by hand as having held stock', async () => {
      await addMovement(ikeja, black, -2);

      expect((await overview(ikeja)).get(black)).toMatchObject({
        notStocked: false,
        lowStock: true,
      });
    });

    it('ignores movements at other locations', async () => {
      await addMovement(warehouse, taupe, 4);

      expect((await overview(ikeja)).get(taupe)).toMatchObject({
        notStocked: true,
      });
    });

    it('keeps a row with a threshold as low stock', async () => {
      await setRow(ikeja, taupe, 0, { safetyStock: 2 });

      expect((await overview(ikeja)).get(taupe)).toMatchObject({
        notStocked: false,
        lowStock: true,
      });
    });

    it('leaves a row holding stock as it was', async () => {
      await setRow(ikeja, taupe, 4);

      expect((await overview(ikeja)).get(taupe)).toMatchObject({
        notStocked: false,
        lowStock: false,
        inStock: 4,
      });
    });

    it('lists low rows without a limit cutting them off by name', async () => {
      // Black sorts first and is fine; Taupe is the low one.
      await setRow(ikeja, black, 9);
      await setRow(ikeja, taupe, 0);
      await addMovement(ikeja, taupe, -1);

      const low = await stock.getInventoryOverview(companyId, {
        storeId,
        locationId: ikeja,
        lowStockOnly: true,
        limit: 1,
      });

      expect(low.map((r) => r.variantId)).toEqual([taupe]);
    });

    it('leaves Not stocked rows out of low stock', async () => {
      expect(await stock.getLowStockItems(companyId, storeId, ikeja)).toEqual(
        [],
      );
    });
  });

  describe('stock history', () => {
    const silent = { skipCacheBump: true, skipAudit: true };

    it('records stock changed from a product or variant page', async () => {
      await pool.query(
        `DELETE FROM inventory_items WHERE product_variant_id = $1`,
        [black],
      );

      await stock.setInventoryLevel(
        companyId,
        black,
        5,
        0,
        undefined,
        undefined,
        {
          ...silent,
        },
      );
      await stock.setInventoryLevel(
        companyId,
        black,
        0,
        0,
        undefined,
        undefined,
        {
          ...silent,
        },
      );

      expect(await movements(black)).toEqual([
        expect.objectContaining({ type: 'adjustment', delta_available: 5 }),
        expect.objectContaining({ type: 'adjustment', delta_available: -5 }),
      ]);
      expect((await overview(warehouse)).get(black)).toMatchObject({
        notStocked: false,
        lowStock: true,
      });
    });

    it('records nothing when a save leaves stock where it was', async () => {
      await trackVariantsAtLocations(db, { companyId, storeId });

      await stock.setInventoryLevel(
        companyId,
        black,
        0,
        0,
        undefined,
        undefined,
        {
          ...silent,
        },
      );

      expect(await movements(black)).toEqual([]);
      expect((await overview(warehouse)).get(black)).toMatchObject({
        notStocked: true,
      });
    });
  });

  describe('reports', () => {
    const query = () => ({
      companyId,
      storeId,
      timezone: 'Africa/Lagos',
    });
    const period = {
      from: '2000-01-01T00:00:00.000Z',
      to: '2100-01-01T00:00:00.000Z',
    };
    const locationsIn = (rows: any[]) => rows.map((r) => r.location).sort();

    beforeEach(async () => {
      await trackVariantsAtLocations(db, { companyId, storeId });
      // Warehouse: Black in stock. Ikeja: Black sold out. Taupe: nowhere.
      await setRow(warehouse, black, 4);
      await addMovement(ikeja, black, 3);
      await addMovement(ikeja, black, -3);
    });

    it('keep sold out and leave out Not stocked in low stock', async () => {
      const report = await operations.lowStockData(query());
      expect(report.rows.map((r: any) => r.sku)).toEqual([sku(black)]);
      expect(locationsIn(report.rows)).toEqual(['Ikeja']);

      const file: any = await exports.exportLowStock(companyId, { storeId });
      expect(file.map((r: any) => [r.sku, r.location])).toEqual([
        [sku(black), 'Ikeja'],
      ]);
    });

    it('leave Not stocked out of the stock snapshot', async () => {
      const report = await operations.stockSnapshotData(query());
      expect(report.rows.map((r: any) => r.sku)).toEqual([
        sku(black),
        sku(black),
      ]);
      expect(locationsIn(report.rows)).toEqual(['Ikeja', 'Warehouse']);

      const file: any = await exports.exportStockSnapshot(companyId, {
        storeId,
      });
      expect(file.map((r: any) => r.sku)).toEqual([sku(black), sku(black)]);
    });

    it('leave Not stocked out of the valuation', async () => {
      const report = await operations.stockValuationData(query());
      expect(report.rows.every((r: any) => r.sku === sku(black))).toBe(true);
      expect(report.rows.length).toBeGreaterThan(0);

      const file: any = await exports.exportValuation(companyId, { storeId });
      expect(file.every((r: any) => r.sku === sku(black))).toBe(true);
      expect(file.length).toBeGreaterThan(0);
    });

    it('leave Not stocked out of the stock period report', async () => {
      const file: any = await exports.exportStockPeriod(companyId, period);
      const mine = file.filter((r: any) =>
        [sku(black), sku(taupe)].includes(r.sku),
      );

      expect(mine.map((r: any) => [r.sku, r.location]).sort()).toEqual([
        [sku(black), 'Ikeja'],
        [sku(black), 'Warehouse'],
      ]);
    });
  });

  describe('removed variants and products', () => {
    let goneVariant: string;
    let goneProductVariant: string;

    beforeEach(async () => {
      goneVariant = await addVariant(product, 'Red', {
        active: false,
        deleted: true,
      });
      // Deleting a product leaves its variants unmarked.
      const gone = await addProduct('Old Towel', { deleted: true });
      goneProductVariant = await addVariant(gone, 'Default');

      await setRow(warehouse, black, 4);
      await setRow(warehouse, goneVariant, 6);
      await setRow(warehouse, goneProductVariant, 8);
    });

    const query = () => ({ companyId, storeId, timezone: 'Africa/Lagos' });
    const skus = (rows: any[]) => rows.map((r) => r.sku);

    it('leave the inventory list, and their stock rows stay', async () => {
      expect([...(await overview(warehouse)).keys()]).toEqual([black]);
      expect(await variantsAt(warehouse)).toEqual(
        [black, goneVariant, goneProductVariant].sort(),
      );
    });

    it('leave low stock', async () => {
      for (const id of [black, goneVariant, goneProductVariant]) {
        await setRow(warehouse, id, 0);
        await addMovement(warehouse, id, -1);
      }

      const low = await stock.getLowStockItems(companyId, storeId, warehouse);
      expect(low.map((r) => r.variantId)).toEqual([black]);

      const across = await stock.getLowStockAcrossStore(companyId, storeId, [
        goneVariant,
        goneProductVariant,
        black,
      ]);
      expect(across.map((r) => r.variantId)).toEqual([black]);

      expect(skus((await operations.lowStockData(query())).rows)).toEqual([
        sku(black),
      ]);
      const file: any = await exports.exportLowStock(companyId, { storeId });
      expect(skus(file)).toEqual([sku(black)]);
    });

    it('leave the stock snapshot and dead stock', async () => {
      expect(skus((await operations.stockSnapshotData(query())).rows)).toEqual([
        sku(black),
      ]);
      expect(skus((await operations.deadStockData(query())).rows)).toEqual([
        sku(black),
      ]);

      const snapshot: any = await exports.exportStockSnapshot(companyId, {
        storeId,
      });
      expect(skus(snapshot)).toEqual([sku(black)]);
      const dead: any = await exports.exportDeadStock(companyId, { storeId });
      expect(skus(dead)).toEqual([sku(black)]);
    });
  });

  describe('top sellers across the store', () => {
    beforeEach(async () => {
      await trackVariantsAtLocations(db, { companyId, storeId });
    });

    it("doesn't call a top seller low because the warehouse has none", async () => {
      await setRow(ikeja, black, 12);
      await addMovement(ikeja, black, 12);

      expect(
        await stock.getLowStockAcrossStore(companyId, storeId, [black]),
      ).toEqual([]);
    });

    it('calls it low once the whole store is short, in the order given', async () => {
      await addMovement(ikeja, black, -3);
      await addMovement(warehouse, taupe, -2);

      const low = await stock.getLowStockAcrossStore(companyId, storeId, [
        taupe,
        black,
      ]);

      expect(low).toEqual([
        expect.objectContaining({
          variantId: taupe,
          productId: product,
          productName: 'Towel Set',
          variantTitle: 'Taupe',
          inStock: 0,
        }),
        expect.objectContaining({ variantId: black, inStock: 0 }),
      ]);
    });

    it('counts reserved and safety stock against what is there', async () => {
      await setRow(ikeja, black, 5, { reserved: 3, safetyStock: 2 });

      expect(
        await stock.getLowStockAcrossStore(companyId, storeId, [black]),
      ).toEqual([expect.objectContaining({ variantId: black, inStock: 0 })]);
    });

    it('ignores stock at a closed location', async () => {
      await setRow(closed, black, 9);
      await addMovement(closed, black, 9);
      await addMovement(ikeja, black, -1);

      expect(
        await stock.getLowStockAcrossStore(companyId, storeId, [black]),
      ).toEqual([expect.objectContaining({ variantId: black })]);
    });

    it('leaves out variants never stocked anywhere', async () => {
      expect(
        await stock.getLowStockAcrossStore(companyId, storeId, [black, taupe]),
      ).toEqual([]);
    });

    it('asks nothing for an empty list', async () => {
      expect(
        await stock.getLowStockAcrossStore(companyId, storeId, []),
      ).toEqual([]);
    });
  });
});
