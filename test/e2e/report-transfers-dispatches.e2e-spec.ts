/**
 * The Transfer and Dispatch Summary and Stock Movements reports say what
 * moved, against a real database.
 *
 * The two summaries used to list only a transfer's or dispatch's header
 * (dates, locations, status), which told a merchant that something
 * happened but not what. Stock Movements listed a 0 row for every
 * reservation and named a movement's order only as "order".
 */
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { OperationsReportService } from 'src/domains/reports/services/operations-report.service';
import { closePool, getPool } from './harness';
import { cleanupTenants, E2E_MARKER } from './fixtures';

describe('transfer and dispatch summaries show what moved', () => {
  let pool: Pool;
  let reports: OperationsReportService;
  const companyId = randomUUID();
  const storeId = randomUUID();
  const warehouse = randomUUID();
  const lekki = randomUUID();
  const product = randomUUID();
  const dressGreen = randomUUID();
  const dressCream = randomUUID();
  const customerId = randomUUID();
  const shippedOrder = randomUUID();
  const pickupOrder = randomUUID();
  let transfer: string;

  const query = {
    companyId,
    timezone: 'Africa/Lagos',
    from: '2026-10-01T00:00:00.000Z',
    to: '2026-10-31T23:59:59.999Z',
  };

  beforeAll(async () => {
    pool = getPool();
    await cleanupTenants(pool);
    reports = new OperationsReportService(drizzle(pool, { schema }) as any);

    const name = `${E2E_MARKER}-reports-${randomUUID().slice(0, 8)}`;
    await pool.query(
      `INSERT INTO companies (id, name, slug, is_active) VALUES ($1, $2, $2, true)`,
      [companyId, name],
    );
    await pool.query(
      `INSERT INTO stores (id, company_id, name, slug, default_currency)
       VALUES ($1, $2, 'Ivory Lane', $3, 'NGN')`,
      [storeId, companyId, `${name}-a`],
    );
    await pool.query(
      `INSERT INTO inventory_locations (id, company_id, store_id, name)
       VALUES ($1, $3, $4, 'Warehouse'), ($2, $3, $4, 'Lekki Store')`,
      [warehouse, lekki, companyId, storeId],
    );
    await pool.query(
      `INSERT INTO products (id, company_id, store_id, name, slug)
       VALUES ($1, $2, $3, 'Belt Wrap Dress', 'belt-wrap-dress')`,
      [product, companyId, storeId],
    );
    await pool.query(
      `INSERT INTO product_variants (id, company_id, store_id, product_id, title, sku, regular_price)
       VALUES ($1, $3, $4, $5, 'S / Green', 'BWD-S-GRN', 30000),
              ($2, $3, $4, $5, 'S / Cream', 'BWD-S-CRM', 30000)`,
      [dressGreen, dressCream, companyId, storeId, product],
    );

    // One transfer of two lines, and one saved with no items.
    transfer = randomUUID();
    const empty = randomUUID();
    await pool.query(
      `INSERT INTO inventory_transfers (id, company_id, from_location_id, to_location_id, reference, status, created_at, completed_at)
       VALUES ($1, $3, $4, $5, 'TRF-0001', 'completed', '2026-10-17T09:00:00Z', '2026-10-17T15:00:00Z'),
              ($2, $3, $4, $5, NULL, 'pending', '2026-10-16T09:00:00Z', NULL)`,
      [transfer, empty, companyId, warehouse, lekki],
    );
    await pool.query(
      `INSERT INTO inventory_transfer_items (id, transfer_id, product_variant_id, quantity)
       VALUES ($1, $3, $4, 5), ($2, $3, $5, 3)`,
      [randomUUID(), randomUUID(), transfer, dressGreen, dressCream],
    );

    // A shipped order to Ikeja, and a pickup order; both dispatched.
    await pool.query(
      `INSERT INTO customers (id, company_id, display_name) VALUES ($1, $2, 'Adaeze Okafor')`,
      [customerId, companyId],
    );
    await pool.query(
      `INSERT INTO orders (id, order_number, company_id, store_id, status, channel, currency,
                           subtotal, discount_total, tax_total, shipping_total, total,
                           customer_id, delivery_method_type, shipping_address)
       VALUES ($1, 'ORD-1001', $3, $4, 'fulfilled', 'online', 'NGN', 60000, 0, 0, 0, 60000,
               $5, 'shipping', '{"firstName":"Tolu","lastName":"Ade","city":"Ikeja","state":"Lagos"}'),
              ($2, 'ORD-1002', $3, $4, 'fulfilled', 'pos', 'NGN', 30000, 0, 0, 0, 30000,
               $5, 'pickup', NULL)`,
      [shippedOrder, pickupOrder, companyId, storeId, customerId],
    );
    await pool.query(
      `INSERT INTO order_items (id, company_id, order_id, name, sku, quantity, unit_price, line_total)
       VALUES ($1, $4, $5, 'Belt Wrap Dress — S / Green', 'BWD-S-GRN', 1, 30000, 30000),
              ($2, $4, $5, 'Belt Wrap Dress — S / Cream', 'BWD-S-CRM', 1, 30000, 30000),
              ($3, $4, $6, 'Belt Wrap Dress — S / Green', 'BWD-S-GRN', 1, 30000, 30000)`,
      [
        randomUUID(),
        randomUUID(),
        randomUUID(),
        companyId,
        shippedOrder,
        pickupOrder,
      ],
    );
    await pool.query(
      `INSERT INTO order_dispatches (id, company_id, store_id, order_id, status, created_at, dispatched_at)
       VALUES ($1, $3, $4, $5, 'dispatched', '2026-10-06T08:00:00Z', '2026-10-06T10:00:00Z'),
              ($2, $3, $4, $6, 'pending', '2026-10-07T08:00:00Z', NULL)`,
      [
        randomUUID(),
        randomUUID(),
        companyId,
        storeId,
        shippedOrder,
        pickupOrder,
      ],
    );
    await seedMovements();
  });

  // Movements: a payment-first dispatch reserves and fulfils at once; a
  // transfer moves stock out; an adjustment has no record behind it.
  const seedMovements = async () => {
    await pool.query(
      `INSERT INTO inventory_movements
         (id, company_id, store_id, location_id, product_variant_id, type,
          delta_available, delta_reserved, ref_type, ref_id, note, created_at)
       VALUES
         ($1, $5, $6, $7, $8, 'reserve', 0, 1, 'order', $9, 'Reserved stock for dispatch of order ORD-1001', '2026-10-06T10:00:00Z'),
         ($2, $5, $6, $7, $8, 'fulfill', -1, -1, 'order', $9, 'Fulfilled reserved stock', '2026-10-06T10:00:01Z'),
         ($3, $5, $6, $7, $8, 'transfer_out', -5, 0, 'transfer', $10, NULL, '2026-10-17T15:00:00Z'),
         ($4, $5, $6, $7, $8, 'adjustment', 10, 0, NULL, NULL, 'Stock count', '2026-10-18T09:00:00Z')`,
      [
        randomUUID(),
        randomUUID(),
        randomUUID(),
        randomUUID(),
        companyId,
        storeId,
        warehouse,
        dressGreen,
        shippedOrder,
        transfer,
      ],
    );
  };

  afterAll(async () => {
    await pool.query(`DELETE FROM orders WHERE company_id = $1`, [companyId]);
    await pool.query(`DELETE FROM companies WHERE id = $1`, [companyId]);
    await cleanupTenants(pool);
    await closePool();
  });

  it('lists each transferred item with its route and a units total', async () => {
    const data = await reports.transferSummaryData(query);

    expect(data.columns.map((c) => c.title)).toEqual([
      'Date',
      'Reference',
      'From',
      'To',
      'Item',
      'SKU',
      'Qty',
      'Status',
    ]);
    expect(data.rows).toEqual([
      {
        created: '2026-10-17',
        reference: 'TRF-0001',
        fromLocation: 'Warehouse',
        toLocation: 'Lekki Store',
        item: 'Belt Wrap Dress — S / Cream',
        sku: 'BWD-S-CRM',
        qty: 3,
        status: 'Completed',
      },
      {
        created: '2026-10-17',
        reference: 'TRF-0001',
        fromLocation: 'Warehouse',
        toLocation: 'Lekki Store',
        item: 'Belt Wrap Dress — S / Green',
        sku: 'BWD-S-GRN',
        qty: 5,
        status: 'Completed',
      },
      // Saved with no items: still listed, so it isn't hidden.
      expect.objectContaining({
        created: '2026-10-16',
        item: '—',
        qty: 0,
        status: 'Pending',
      }),
    ]);
    expect(data.totals).toMatchObject({ reference: '2 transfers', qty: 8 });
  });

  it('lists each dispatched item with its order, customer and destination', async () => {
    const data = await reports.dispatchSummaryData(query);

    expect(data.columns.map((c) => c.title)).toEqual([
      'Date',
      'Order',
      'Customer',
      'Destination',
      'Item',
      'SKU',
      'Qty',
      'Status',
    ]);
    expect(data.rows).toEqual([
      // Still waiting: dated by when it was asked for.
      {
        date: '2026-10-07',
        order: 'ORD-1002',
        customer: 'Adaeze Okafor',
        destination: 'Pickup',
        item: 'Belt Wrap Dress — S / Green',
        sku: 'BWD-S-GRN',
        qty: 1,
        status: 'Pending',
      },
      // Addressed to someone else: the parcel's name wins.
      {
        date: '2026-10-06',
        order: 'ORD-1001',
        customer: 'Tolu Ade',
        destination: 'Ikeja, Lagos',
        item: 'Belt Wrap Dress — S / Cream',
        sku: 'BWD-S-CRM',
        qty: 1,
        status: 'Dispatched',
      },
      expect.objectContaining({
        order: 'ORD-1001',
        item: 'Belt Wrap Dress — S / Green',
      }),
    ]);
    expect(data.totals).toMatchObject({ order: '2 dispatches', qty: 3 });
  });

  it('lists changes to stock on hand, each with its order or transfer', async () => {
    const data = await reports.stockMovementsData(query);

    expect(data.rows.map((r) => [r.type, r.delta, r.reference])).toEqual([
      ['Adjustment', 10, ''],
      ['Transfer Out', -5, 'TRF-0001'],
      // The fulfil names its order; the 0 reservation beside it is gone.
      ['Fulfill', -1, 'ORD-1001'],
    ]);
    expect(data.totals).toMatchObject({ delta: 4 });
    expect(data.note).toMatch(/Reservations aren't listed/);
  });
});
