/**
 * A manual order created with its items, against a real database.
 *
 * The create page lets people add products before saving. The order and
 * its lines are written in one transaction: a product that can't be
 * reserved stops the whole thing, naming the product, and leaves no
 * half-built order behind.
 */
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { ManualOrdersService } from 'src/domains/commerce/orders/manual-orders.service';
import { InventoryStockService } from 'src/domains/commerce/inventory/services/inventory-stock.service';
import { InventoryLedgerService } from 'src/domains/commerce/inventory/services/inventory-ledger.service';
import { InvoiceTotalsService } from 'src/domains/billing/invoice/invoice-totals.service';
import { closePool, getPool } from './harness';
import { cleanupTenants, E2E_MARKER } from './fixtures';

describe('creating a manual order with its items', () => {
  let pool: Pool;
  let service: ManualOrdersService;
  const companyId = randomUUID();
  const storeId = randomUUID();
  const lekki = randomUUID();
  const product = randomUUID();
  const lamp = randomUUID();
  const sofa = randomUUID();

  const orderCount = async () =>
    Number(
      (
        await pool.query(
          `SELECT count(*)::int AS n FROM orders WHERE company_id = $1`,
          [companyId],
        )
      ).rows[0].n,
    );

  beforeAll(async () => {
    pool = getPool();
    await cleanupTenants(pool);
    const db = drizzle(pool, { schema });
    const noop = async () => undefined;
    const stock = new InventoryStockService(
      db as any,
      { bumpCompanyVersion: noop } as any,
      { logAction: noop } as any,
      {} as any,
      new InventoryLedgerService(db as any),
    );
    service = new ManualOrdersService(
      db as any,
      { bumpCompanyVersion: noop } as any,
      { logAction: noop } as any,
      stock,
      {} as any,
      {} as any,
      new InvoiceTotalsService(),
      {} as any,
    );

    const name = `${E2E_MARKER}-create-items-${randomUUID().slice(0, 8)}`;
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
       VALUES ($1, $2, $3, 'Lekki showroom')`,
      [lekki, companyId, storeId],
    );
    await pool.query(
      `INSERT INTO products (id, company_id, store_id, name, slug)
       VALUES ($1, $2, $3, 'Brass floor lamp', $4)`,
      [product, companyId, storeId, `lamp-${product.slice(0, 6)}`],
    );
    await pool.query(
      `INSERT INTO product_variants (id, company_id, store_id, product_id, title, sku, regular_price)
       VALUES ($1, $3, $4, $5, 'Default Title', $6, 76000),
              ($2, $3, $4, $5, '3-seater', $7, 950000)`,
      [
        lamp,
        sofa,
        companyId,
        storeId,
        product,
        `LAMP-${lamp.slice(0, 6)}`,
        `SOFA-${sofa.slice(0, 6)}`,
      ],
    );
    await pool.query(
      `INSERT INTO inventory_items (id, company_id, store_id, location_id, product_variant_id, available, reserved, safety_stock)
       VALUES ($1, $3, $4, $5, $6, 8, 0, 0), ($2, $3, $4, $5, $7, 1, 0, 0)`,
      [randomUUID(), randomUUID(), companyId, storeId, lekki, lamp, sofa],
    );
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM orders WHERE company_id = $1`, [companyId]);
    await pool.query(`DELETE FROM companies WHERE id = $1`, [companyId]);
    await cleanupTenants(pool);
    await closePool();
  });

  it('saves the products and custom lines with the order', async () => {
    const order = await service.createManualOrder(companyId, {
      storeId,
      currency: 'NGN',
      originInventoryLocationId: lekki,
      items: [
        { variantId: lamp, quantity: 2 },
        { variantId: sofa, quantity: 1, unitPrice: 900000 },
      ],
      customItems: [
        { name: 'Delivery to Ikoyi', quantity: 1, unitPrice: 15000 },
      ],
    });

    const lines = await pool.query(
      `SELECT name, quantity, unit_price::numeric AS price FROM order_items
       WHERE order_id = $1 ORDER BY unit_price`,
      [order.id],
    );
    expect(lines.rows.map((r) => [r.quantity, Number(r.price)])).toEqual([
      [2, 76000], // the variant's own price
      [1, 900000], // the price set on the create page
    ]);

    const custom = await pool.query(
      `SELECT name, quantity FROM order_custom_items WHERE order_id = $1`,
      [order.id],
    );
    expect(custom.rows).toEqual([{ name: 'Delivery to Ikoyi', quantity: 1 }]);

    // Stock First: the products' stock is held, as adding them later does.
    const held = await pool.query(
      `SELECT product_variant_id, quantity FROM inventory_reservations
       WHERE order_id = $1 AND status = 'reserved'`,
      [order.id],
    );
    expect(
      Object.fromEntries(
        held.rows.map((r) => [r.product_variant_id, r.quantity]),
      ),
    ).toEqual({ [lamp]: 2, [sofa]: 1 });

    const [totals] = (
      await pool.query(
        `SELECT subtotal::numeric AS s FROM orders WHERE id = $1`,
        [order.id],
      )
    ).rows;
    expect(Number(totals.s)).toBe(2 * 76000 + 900000 + 15000);
  });

  it('creates nothing when a product is short, and names it', async () => {
    const before = await orderCount();
    await expect(
      service.createManualOrder(companyId, {
        storeId,
        currency: 'NGN',
        originInventoryLocationId: lekki,
        items: [
          { variantId: lamp, quantity: 1 },
          // The one sofa is held by the order above.
          { variantId: sofa, quantity: 1 },
        ],
      }),
    ).rejects.toThrow(/^Brass floor lamp - 3-seater: Insufficient/);
    expect(await orderCount()).toBe(before);
  });

  it('still creates an empty order when given no items', async () => {
    const order = await service.createManualOrder(companyId, {
      storeId,
      currency: 'NGN',
      originInventoryLocationId: lekki,
    });
    const lines = await pool.query(
      `SELECT count(*)::int AS n FROM order_items WHERE order_id = $1`,
      [order.id],
    );
    expect(lines.rows[0].n).toBe(0);
  });
});
