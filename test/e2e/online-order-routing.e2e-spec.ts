/**
 * Where an online order ships from, against a real database: only this
 * store's active locations that ship online orders count, the customer's
 * state wins when that location has the whole order, and a warehouse goes
 * before a shop otherwise.
 */
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { InventoryAvailabilityService } from 'src/domains/commerce/inventory/services/inventory-availability.service';
import { closePool, getPool } from './harness';
import { cleanupTenants, E2E_MARKER } from './fixtures';

describe('online order routing', () => {
  let pool: Pool;
  let availability: InventoryAvailabilityService;
  const companyId = randomUUID();
  const storeId = randomUUID();
  const otherStoreId = randomUUID();
  const productId = randomUUID();
  const towel = randomUUID();
  const robe = randomUUID();
  const loc = {
    warehouse: randomUUID(),
    lekki: randomUUID(),
    abuja: randomUUID(),
    ikejaOffline: randomUUID(),
    closed: randomUUID(),
    otherStore: randomUUID(),
  };

  const addLocation = (
    id: string,
    store: string,
    name: string,
    type: string,
    region: string,
    online: boolean,
    active = true,
  ) =>
    pool.query(
      `INSERT INTO inventory_locations (id, company_id, store_id, name, type, region, fulfills_online_orders, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, companyId, store, name, type, region, online, active],
    );

  const stock = (locationId: string, variantId: string, available: number) =>
    pool.query(
      `INSERT INTO inventory_items (id, company_id, store_id, location_id, product_variant_id, available)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5)`,
      [companyId, storeId, locationId, variantId, available],
    );

  beforeAll(async () => {
    pool = getPool();
    await cleanupTenants(pool);
    availability = new InventoryAvailabilityService(
      drizzle(pool, { schema }) as any,
    );

    const name = `${E2E_MARKER}-routing-${randomUUID().slice(0, 8)}`;
    await pool.query(
      `INSERT INTO companies (id, name, slug, is_active) VALUES ($1, $2, $2, true)`,
      [companyId, name],
    );
    for (const [id, suffix] of [
      [storeId, 'a'],
      [otherStoreId, 'b'],
    ]) {
      await pool.query(
        `INSERT INTO stores (id, company_id, name, slug, default_currency)
         VALUES ($1, $2, 'Ivory Lane', $3, 'NGN')`,
        [id, companyId, `${name}-${suffix}`],
      );
    }

    await addLocation(
      loc.warehouse,
      storeId,
      'Warehouse',
      'warehouse',
      'LAGOS',
      true,
    );
    await addLocation(
      loc.lekki,
      storeId,
      'Lekki Store',
      'retail',
      'Lagos',
      true,
    );
    await addLocation(
      loc.abuja,
      storeId,
      'Abuja Store',
      'retail',
      'Abuja Federal Capital Territory',
      true,
    );
    await addLocation(
      loc.ikejaOffline,
      storeId,
      'Ikeja Store',
      'retail',
      'Lagos',
      false,
    );
    await addLocation(
      loc.closed,
      storeId,
      'Old Abuja Store',
      'retail',
      'FCT',
      true,
      false,
    );
    await addLocation(
      loc.otherStore,
      otherStoreId,
      'Warehouse',
      'warehouse',
      'FCT',
      true,
    );

    await pool.query(
      `INSERT INTO products (id, company_id, store_id, name, slug)
       VALUES ($1, $2, $3, 'Linen', $4)`,
      [productId, companyId, storeId, `linen-${productId.slice(0, 6)}`],
    );
    for (const id of [towel, robe]) {
      await pool.query(
        `INSERT INTO product_variants (id, company_id, store_id, product_id, regular_price)
         VALUES ($1, $2, $3, $4, 10000)`,
        [id, companyId, storeId, productId],
      );
    }

    await stock(loc.warehouse, towel, 10);
    await stock(loc.warehouse, robe, 5);
    await stock(loc.lekki, towel, 3);
    await stock(loc.abuja, towel, 2);
    await stock(loc.ikejaOffline, towel, 50);
    await stock(loc.closed, towel, 50);
    await stock(loc.otherStore, towel, 50);
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM companies WHERE id = $1`, [companyId]);
    await cleanupTenants(pool);
    await closePool();
  });

  it("counts only this store's active locations that ship online orders, warehouse first", async () => {
    const ids = await availability.getOnlineLocationIds(companyId, storeId);

    expect(ids[0]).toBe(loc.warehouse);
    expect([...ids].sort()).toEqual(
      [loc.warehouse, loc.lekki, loc.abuja].sort(),
    );
  });

  it('ships an Abuja order from the Abuja shop when it has everything', async () => {
    await expect(
      availability.pickOnlineOrigin(
        companyId,
        storeId,
        [{ variantId: towel, quantity: 2 }],
        'FCT',
      ),
    ).resolves.toEqual({ locationId: loc.abuja, fillsAll: true });
  });

  it("ships from the warehouse when the customer's state can't fill the order", async () => {
    await expect(
      availability.pickOnlineOrigin(
        companyId,
        storeId,
        [
          { variantId: towel, quantity: 1 },
          { variantId: robe, quantity: 1 },
        ],
        'Abuja',
      ),
    ).resolves.toEqual({ locationId: loc.warehouse, fillsAll: true });
  });

  it('prefers the warehouse to a shop in the same state', async () => {
    await expect(
      availability.pickOnlineOrigin(
        companyId,
        storeId,
        [{ variantId: towel, quantity: 2 }],
        'Lagos',
      ),
    ).resolves.toEqual({ locationId: loc.warehouse, fillsAll: true });
  });

  it("never counts a switched-off shop's stock, so a large order can't be filled", async () => {
    const choice = await availability.pickOnlineOrigin(
      companyId,
      storeId,
      [{ variantId: towel, quantity: 20 }],
      'Lagos',
    );

    expect(choice?.fillsAll).toBe(false);
  });
});
