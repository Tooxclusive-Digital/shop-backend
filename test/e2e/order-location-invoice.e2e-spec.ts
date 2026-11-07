/**
 * Changing where an order ships from leaves its invoice alone, against a
 * real database.
 *
 * The change used to run the same sync as an edit to the order's items, which
 * voids an issued or paid invoice and starts a draft. Invoices don't say where
 * goods ship from, so a paid order's invoice went back to draft for nothing
 * and had to be issued again.
 */
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { ManualOrdersService } from 'src/domains/commerce/orders/manual-orders.service';
import { closePool, getPool } from './harness';
import { cleanupTenants, seedTwoTenants, TwoTenants } from './fixtures';

describe('changing an order location keeps its invoice', () => {
  let pool: Pool;
  let manual: ManualOrdersService;
  let syncInvoiceAfterItems: jest.Mock;
  let t: TwoTenants;
  let company: string;

  const store = randomUUID();
  const orderIds: string[] = [];

  const addOrder = async () => {
    const id = randomUUID();
    orderIds.push(id);
    await pool.query(
      `INSERT INTO orders (id, order_number, company_id, store_id, status, channel,
                           currency, subtotal, discount_total, tax_total,
                           shipping_total, total)
       VALUES ($1, $2, $3, $4, 'paid', 'pos', 'NGN', 50000, 0, 0, 0, 50000)`,
      [id, `ORD-${id.slice(0, 8)}`, company, store],
    );
    return id;
  };

  const addInvoice = async (orderId: string, status: string) => {
    await pool.query(
      `INSERT INTO invoices (id, company_id, store_id, order_id, currency, status, type, number,
                             customer_snapshot, subtotal_minor, total_minor, paid_minor, balance_minor)
       VALUES ($1, $2, $3, $4, 'NGN', $5, 'invoice', $6, $7, 5000000, 5000000, 5000000, 0)`,
      [
        randomUUID(),
        company,
        store,
        orderId,
        status,
        `INV-${orderId.slice(0, 8)}`,
        JSON.stringify({ name: 'Adaeze Okafor' }),
      ],
    );
  };

  const invoiceOf = async (orderId: string) =>
    (await pool.query(`SELECT * FROM invoices WHERE order_id = $1`, [orderId]))
      .rows;

  beforeAll(async () => {
    pool = getPool();
    await cleanupTenants(pool);
    t = await seedTwoTenants(pool);
    company = t.a.companyId;

    syncInvoiceAfterItems = jest.fn().mockResolvedValue(null);
    manual = Object.assign(Object.create(ManualOrdersService.prototype), {
      db: drizzle(pool, { schema }),
      cache: { bumpCompanyVersion: async () => undefined },
      syncInvoiceAfterItems,
    });

    await pool.query(
      `INSERT INTO stores (id, company_id, name, slug, default_currency)
       VALUES ($1, $2, 'Ivory Lane', $3, 'NGN')`,
      [store, company, `ivory-${store.slice(0, 8)}`],
    );
  });

  beforeEach(() => syncInvoiceAfterItems.mockClear());

  afterAll(async () => {
    await pool.query(`DELETE FROM invoices WHERE company_id = $1`, [company]);
    await pool.query(`DELETE FROM orders WHERE id = ANY($1::uuid[])`, [
      orderIds,
    ]);
    await cleanupTenants(pool, t);
    await closePool();
  });

  it.each(['issued', 'partially_paid', 'paid'])(
    'leaves a %s invoice exactly as it is',
    async (status) => {
      const order = await addOrder();
      await addInvoice(order, status);
      const before = await invoiceOf(order);

      await manual.syncInvoiceAfterLocationChange(company, order);

      expect(await invoiceOf(order)).toEqual(before);
      expect(syncInvoiceAfterItems).not.toHaveBeenCalled();
    },
  );

  it('still updates a draft', async () => {
    const order = await addOrder();
    await addInvoice(order, 'draft');

    await manual.syncInvoiceAfterLocationChange(company, order);

    expect(syncInvoiceAfterItems).toHaveBeenCalledWith(company, order);
  });

  it('still syncs an order with no invoice yet', async () => {
    const order = await addOrder();

    await manual.syncInvoiceAfterLocationChange(company, order);

    expect(syncInvoiceAfterItems).toHaveBeenCalledWith(company, order);
  });
});
