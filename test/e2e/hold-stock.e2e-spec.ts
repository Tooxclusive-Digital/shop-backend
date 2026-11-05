/**
 * Holding a Payment First order's stock by hand, against a real database.
 *
 * Payment First holds nothing until dispatch, so a part-paid order's stock
 * could be sold at the till or online first. Hold stock holds the order's
 * lines at its location, as much as is there; the hold then follows item
 * edits and location changes, dispatch counts it as the order's own, and
 * Release stock lets it go.
 */
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { InventoryStockService } from 'src/domains/commerce/inventory/services/inventory-stock.service';
import { InventoryLedgerService } from 'src/domains/commerce/inventory/services/inventory-ledger.service';
import { OrderDispatchService } from 'src/domains/commerce/orders/order-dispatch.service';
import { closePool, getPool } from './harness';
import { cleanupTenants, E2E_MARKER } from './fixtures';

describe('holding stock on Payment First orders', () => {
  let pool: Pool;
  let db: any;
  let stock: InventoryStockService;
  const companyId = randomUUID();
  const storeId = randomUUID();
  const ikeja = randomUUID();
  const abuja = randomUUID();
  const product = randomUUID();
  const black = randomUUID();
  const taupe = randomUUID();

  const setStock = async (
    locationId: string,
    variantId: string,
    available: number,
  ) => {
    const updated = await pool.query(
      `UPDATE inventory_items SET available = $4
       WHERE company_id = $1 AND location_id = $2 AND product_variant_id = $3`,
      [companyId, locationId, variantId, available],
    );
    if (updated.rowCount) return;
    await pool.query(
      `INSERT INTO inventory_items (id, company_id, store_id, location_id, product_variant_id, available, reserved, safety_stock)
       VALUES ($1, $2, $3, $4, $5, $6, 0, 0)`,
      [randomUUID(), companyId, storeId, locationId, variantId, available],
    );
  };

  const reservedAt = async (locationId: string, variantId: string) =>
    Number(
      (
        await pool.query(
          `SELECT reserved FROM inventory_items
           WHERE company_id = $1 AND location_id = $2 AND product_variant_id = $3`,
          [companyId, locationId, variantId],
        )
      ).rows[0]?.reserved ?? 0,
    );

  /** A Payment First order at Ikeja: Black x2, Taupe x3. */
  const order = async (fulfillmentModel = 'payment_first', status = 'paid') => {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO orders (id, order_number, company_id, store_id, status, channel, currency,
         subtotal, discount_total, tax_total, shipping_total, total,
         fulfillment_model, origin_inventory_location_id)
       VALUES ($1, $2, $3, $4, $5, 'pos', 'NGN', 325000, 0, 0, 0, 325000, $6, $7)`,
      [
        id,
        `ORD-${id.slice(0, 6)}`,
        companyId,
        storeId,
        status,
        fulfillmentModel,
        ikeja,
      ],
    );
    await pool.query(
      `INSERT INTO order_items (id, company_id, order_id, variant_id, name, quantity, unit_price, line_total)
       VALUES ($1, $3, $4, $5, 'Flove Cotton Towel Set - Black', 2, 65000, 130000),
              ($2, $3, $4, $6, 'Flove Cotton Towel Set - Taupe', 3, 65000, 195000)`,
      [randomUUID(), randomUUID(), companyId, id, black, taupe],
    );
    return id;
  };

  const hold = (orderId: string) =>
    db.transaction((tx: any) =>
      stock.holdOrderStockInTx(tx, companyId, orderId, null),
    );

  beforeAll(async () => {
    pool = getPool();
    await cleanupTenants(pool);
    db = drizzle(pool, { schema });
    // Hold and release only use the database and the ledger.
    stock = new InventoryStockService(
      db,
      {} as any,
      {} as any,
      {} as any,
      new InventoryLedgerService(db),
    );

    const name = `${E2E_MARKER}-hold-stock-${randomUUID().slice(0, 8)}`;
    await pool.query(
      `INSERT INTO companies (id, name, slug, is_active) VALUES ($1, $2, $2, true)`,
      [companyId, name],
    );
    await pool.query(
      `INSERT INTO stores (id, company_id, name, slug, default_currency)
       VALUES ($1, $2, 'Ivory Lane', $3, 'NGN')`,
      [storeId, companyId, `${name}-store`],
    );
    await pool.query(
      `INSERT INTO inventory_locations (id, company_id, store_id, name)
       VALUES ($1, $3, $4, 'Ikeja'), ($2, $3, $4, 'Abuja')`,
      [ikeja, abuja, companyId, storeId],
    );
    await pool.query(
      `INSERT INTO products (id, company_id, store_id, name, slug)
       VALUES ($1, $2, $3, 'Flove Cotton Towel Set', $4)`,
      [product, companyId, storeId, `flove-${product.slice(0, 6)}`],
    );
    await pool.query(
      `INSERT INTO product_variants (id, company_id, store_id, product_id, title, sku, regular_price)
       VALUES ($1, $3, $4, $5, 'Black', $6, 65000),
              ($2, $3, $4, $5, 'Taupe', $7, 65000)`,
      [
        black,
        taupe,
        companyId,
        storeId,
        product,
        `FL-BLK-${black.slice(0, 6)}`,
        `FL-TAU-${taupe.slice(0, 6)}`,
      ],
    );
  });

  beforeEach(async () => {
    await pool.query(`DELETE FROM orders WHERE company_id = $1`, [companyId]);
    await pool.query(
      `DELETE FROM inventory_reservations WHERE company_id = $1`,
      [companyId],
    );
    await pool.query(`DELETE FROM inventory_items WHERE company_id = $1`, [
      companyId,
    ]);
    await setStock(ikeja, black, 5);
    await setStock(ikeja, taupe, 1);
    await setStock(abuja, black, 5);
    await setStock(abuja, taupe, 5);
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM orders WHERE company_id = $1`, [companyId]);
    await pool.query(`DELETE FROM companies WHERE id = $1`, [companyId]);
    await cleanupTenants(pool);
    await closePool();
  });

  it("holds what's there and reports the rest as short", async () => {
    const orderId = await order();
    const res = await hold(orderId);

    expect(res.shortfalls).toEqual([{ variantId: taupe, quantity: 2 }]);
    expect(await reservedAt(ikeja, black)).toBe(2);
    expect(await reservedAt(ikeja, taupe)).toBe(1);

    const events = await pool.query(
      `SELECT type FROM order_events WHERE order_id = $1`,
      [orderId],
    );
    expect(events.rows.map((r) => r.type)).toEqual(['stock_held']);
  });

  it('tops up when held again after a restock', async () => {
    const orderId = await order();
    await hold(orderId);
    await setStock(ikeja, taupe, 4);

    const res = await hold(orderId);
    expect(res.shortfalls).toEqual([]);
    expect(await reservedAt(ikeja, taupe)).toBe(3);
    expect(await reservedAt(ikeja, black)).toBe(2);
  });

  it('follows the lines when they change', async () => {
    const orderId = await order();
    await setStock(ikeja, taupe, 5);
    await hold(orderId);

    await pool.query(
      `UPDATE order_items SET quantity = 1 WHERE order_id = $1 AND variant_id = $2`,
      [orderId, black],
    );
    await pool.query(
      `DELETE FROM order_items WHERE order_id = $1 AND variant_id = $2`,
      [orderId, taupe],
    );
    await db.transaction((tx: any) =>
      stock.syncOrderHoldToLinesInTx(tx, companyId, orderId, ikeja),
    );

    expect(await reservedAt(ikeja, black)).toBe(1);
    expect(await reservedAt(ikeja, taupe)).toBe(0);
  });

  it('moves the hold to a new location', async () => {
    const orderId = await order();
    await hold(orderId);

    const short = await db.transaction((tx: any) =>
      stock.syncOrderHoldToLinesInTx(tx, companyId, orderId, abuja),
    );
    expect(short).toEqual([]);
    expect(await reservedAt(ikeja, black)).toBe(0);
    expect(await reservedAt(ikeja, taupe)).toBe(0);
    expect(await reservedAt(abuja, black)).toBe(2);
    expect(await reservedAt(abuja, taupe)).toBe(3);
  });

  it("lets dispatch count the order's own hold as its own", async () => {
    const orderId = await order();
    await setStock(ikeja, black, 2);
    await setStock(ikeja, taupe, 3);
    await hold(orderId);

    // Everything at Ikeja is now reserved, all of it by this order.
    const check = (OrderDispatchService.prototype as any)
      .assertEnoughStockForDispatch;
    const items = [
      { variantId: black, quantity: 2 },
      { variantId: taupe, quantity: 3 },
    ];
    await expect(
      check.call({ db }, companyId, ikeja, items, orderId),
    ).resolves.toBeUndefined();

    // Another order can't have it.
    const other = await order();
    await expect(
      check.call({ db }, companyId, ikeja, items, other),
    ).rejects.toThrow(/only 0 available/);
  });

  it('releases the hold', async () => {
    const orderId = await order();
    await hold(orderId);

    await db.transaction((tx: any) =>
      stock.releaseOrderStockInTx(tx, companyId, orderId, null),
    );
    expect(await reservedAt(ikeja, black)).toBe(0);
    expect(await reservedAt(ikeja, taupe)).toBe(0);
    expect(
      await db.transaction((tx: any) =>
        stock.hasActiveReservationsInTx(tx, companyId, orderId),
      ),
    ).toBe(false);
  });

  it('refuses Stock First and closed orders', async () => {
    await expect(hold(await order('stock_first'))).rejects.toThrow(
      /Only Payment First/,
    );
    await expect(
      hold(await order('payment_first', 'fulfilled')),
    ).rejects.toThrow(/fulfilled/);
  });
});
