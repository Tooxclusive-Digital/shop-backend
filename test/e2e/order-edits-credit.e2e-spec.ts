/**
 * Order edits held to what's been paid, against a real database
 * (docs/store-credit/plan.md, Phase 1b), with the real order and invoice
 * services, since the invoice is voided, redrafted and issued again:
 * - a paid order loses an item only when its value is kept as store
 *   credit; the invoice keeps its number and stays paid at the new total;
 * - a part-paid order can't be cut below what's been paid, unless the
 *   difference is kept as credit; then it's paid in full;
 * - cutting it to no less than what's been paid needs nothing.
 */
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { ManualOrdersService } from 'src/domains/commerce/orders/manual-orders.service';
import { OrderEditsService } from 'src/domains/commerce/orders/order-edits.service';
import { InvoiceService } from 'src/domains/billing/invoice/invoice.service';
import { InvoiceTotalsService } from 'src/domains/billing/invoice/invoice-totals.service';
import { InventoryStockService } from 'src/domains/commerce/inventory/services/inventory-stock.service';
import { InventoryLedgerService } from 'src/domains/commerce/inventory/services/inventory-ledger.service';
import { StoreCreditService } from 'src/domains/customers/store-credit/store-credit.service';
import { closePool, getPool } from './harness';
import {
  cleanupTenants,
  E2E_MARKER,
  seedTwoTenants,
  TwoTenants,
} from './fixtures';

describe('order edits held to what was paid', () => {
  let pool: Pool;
  let manual: ManualOrdersService;
  let invoicesService: InvoiceService;
  let edits: OrderEditsService;
  let t: TwoTenants;
  let company: string;

  const store = randomUUID();
  const location = randomUUID();
  const customer = randomUUID();

  const actor = () =>
    ({ id: t.a.userId, companyId: company, firstName: 'Amaka' }) as any;

  /** An order of custom lines, invoiced and issued, with `paidMinor` paid. */
  const makeOrder = async (opts: {
    status: 'paid' | 'lay_buy';
    linesMinor: number[];
    paidMinor: number;
    customerId?: string | null;
  }) => {
    const id = randomUUID();
    const totalMinor = opts.linesMinor.reduce((a, b) => a + b, 0);
    await pool.query(
      `INSERT INTO orders (id, order_number, company_id, store_id, status, channel, currency,
                           subtotal, discount_total, tax_total, shipping_total, total,
                           subtotal_minor, total_minor, customer_id, origin_inventory_location_id,
                           fulfillment_model)
       VALUES ($1, $2, $3, $4, $5, 'manual', 'NGN', $6, 0, 0, 0, $6, $7, $7, $8, $9, 'stock_first')`,
      [
        id,
        `ORD-${id.slice(0, 8)}`,
        company,
        store,
        opts.status,
        (totalMinor / 100).toFixed(2),
        totalMinor,
        opts.customerId === undefined ? customer : opts.customerId,
        location,
      ],
    );
    const lineIds: string[] = [];
    for (const [i, minor] of opts.linesMinor.entries()) {
      const lineId = randomUUID();
      lineIds.push(lineId);
      await pool.query(
        `INSERT INTO order_custom_items (id, store_id, company_id, order_id, name, quantity,
                                         unit_price, unit_price_minor, line_total, line_total_minor)
         VALUES ($1, $2, $3, $4, $5, 1, $6, $7, $6, $7)`,
        [
          lineId,
          store,
          company,
          id,
          `Line ${i + 1}`,
          (minor / 100).toFixed(2),
          minor,
        ],
      );
    }

    // The invoice, through the same calls the app makes.
    const draft = await manual.syncInvoiceAfterItems(company, id);
    await invoicesService.issueInvoice(
      (draft as any).id,
      {},
      company,
      t.a.userId,
      undefined,
      { autoSyncZoho: false },
    );
    await pool.query(
      `UPDATE invoices SET paid_minor = $2, balance_minor = total_minor - $2,
              status = (CASE WHEN $2 >= total_minor THEN 'paid' ELSE 'partially_paid' END)::invoice_status
        WHERE id = $1`,
      [(draft as any).id, opts.paidMinor],
    );
    return { id, lineIds };
  };

  const invoiceOf = async (orderId: string) =>
    (
      await pool.query(
        `SELECT number, status, total_minor, paid_minor, balance_minor
           FROM invoices WHERE order_id = $1 AND status <> 'void'
          ORDER BY created_at DESC LIMIT 1`,
        [orderId],
      )
    ).rows[0];

  const orderOf = async (orderId: string) =>
    (
      await pool.query(
        `SELECT status, total_minor, paid_at FROM orders WHERE id = $1`,
        [orderId],
      )
    ).rows[0];

  const creditOf = async (customerId: string) =>
    Number(
      (
        await pool.query(
          `SELECT store_credit_minor FROM customers WHERE id = $1`,
          [customerId],
        )
      ).rows[0].store_credit_minor,
    );

  const removeLine = (orderId: string, lineId: string, keep?: boolean) =>
    edits.editWithinPaid(
      company,
      orderId,
      actor(),
      (tx, ctx) =>
        manual.removeCustomItem(company, orderId, lineId, actor(), undefined, {
          tx,
          ...ctx,
        }),
      { keepExtraAsCredit: keep },
    );

  const cleanup = async () => {
    const companies = `(SELECT id FROM companies WHERE name LIKE $1)`;
    for (const table of [
      'store_credit_entries',
      'invoice_lines',
      'invoices',
      'order_events',
      'order_custom_items',
      'orders',
      'invoice_series',
    ]) {
      await pool.query(
        `DELETE FROM ${table} WHERE company_id IN ${companies}`,
        [`${E2E_MARKER}-%`],
      );
    }
    await cleanupTenants(pool);
  };

  beforeAll(async () => {
    pool = getPool();
    await cleanup();
    const db = drizzle(pool, { schema });
    const cache = { bumpCompanyVersion: async () => undefined };
    const audit = { logAction: async () => undefined };
    const totals = new InvoiceTotalsService();
    invoicesService = Reflect.construct(InvoiceService, [
      db,
      totals,
      audit,
      cache,
      {},
      {},
    ]) as InvoiceService;
    const ledger = new InventoryLedgerService(db as any);
    const stock = Reflect.construct(InventoryStockService, [
      db,
      cache,
      audit,
      {},
      ledger,
    ]);
    manual = Reflect.construct(ManualOrdersService, [
      db,
      cache,
      audit,
      stock,
      invoicesService,
      // The Invoicing plugin on.
      { getSetting: async () => true, isPluginEnabled: async () => true },
      totals,
    ]) as ManualOrdersService;
    const credit = new StoreCreditService(
      db as any,
      audit as any,
      cache as any,
      { send: async () => undefined } as any,
    );
    edits = new OrderEditsService(
      db as any,
      manual,
      invoicesService,
      credit,
      cache as any,
    );

    t = await seedTwoTenants(pool);
    company = t.a.companyId;
    await pool.query(
      `INSERT INTO stores (id, company_id, name, slug, default_currency)
       VALUES ($1, $2, 'Ivory Lane', $3, 'NGN')`,
      [store, company, `ivory-${store.slice(0, 8)}`],
    );
    await pool.query(
      `INSERT INTO inventory_locations (id, company_id, store_id, name)
       VALUES ($1, $2, $3, 'Lekki showroom')`,
      [location, company, store],
    );
    await pool.query(
      `INSERT INTO customers (id, company_id, store_id, display_name)
       VALUES ($1, $2, $3, 'Mr Rasak')`,
      [customer, company, store],
    );
    await pool.query(
      `INSERT INTO invoice_series (id, company_id, name, prefix)
       VALUES ($1, $2, 'Default', 'INV-')`,
      [randomUUID(), company],
    );
  });

  afterAll(async () => {
    await cleanup();
    await closePool();
  });

  it('refuses to drop an item from a paid order without keeping it as credit', async () => {
    // Mr Rasak's case: ₦2,876,000 paid, then a ₦200,000 item dropped.
    const { id, lineIds } = await makeOrder({
      status: 'paid',
      linesMinor: [267_600_000, 20_000_000],
      paidMinor: 287_600_000,
    });
    const before = await invoiceOf(id);

    await expect(removeLine(id, lineIds[1])).rejects.toThrow(
      /This order is paid/,
    );
    expect(await invoiceOf(id)).toEqual(before);
    expect(await creditOf(customer)).toBe(0);
  });

  it('drops it as store credit: invoice reissued under its number, paid at the new total', async () => {
    const { id, lineIds } = await makeOrder({
      status: 'paid',
      linesMinor: [267_600_000, 20_000_000],
      paidMinor: 287_600_000,
    });
    const before = await invoiceOf(id);

    const res = await removeLine(id, lineIds[1], true);

    expect(res.creditedMinor).toBe(20_000_000);
    expect(await creditOf(customer)).toBe(20_000_000);
    const inv = await invoiceOf(id);
    expect(inv.number).toBe(before.number);
    expect(inv.status).toBe('paid');
    expect(Number(inv.total_minor)).toBe(267_600_000);
    expect(Number(inv.paid_minor)).toBe(267_600_000);
    expect(Number(inv.balance_minor)).toBe(0);
    const ord = await orderOf(id);
    expect(ord.status).toBe('paid');
    expect(Number(ord.total_minor)).toBe(267_600_000);

    const { rows } = await pool.query(
      `SELECT kind, amount_minor FROM store_credit_entries WHERE order_id = $1`,
      [id],
    );
    expect(rows).toEqual([{ kind: 'dropped_item', amount_minor: '20000000' }]);
  });

  it('refuses to cut a part-paid order below what was paid', async () => {
    const { id, lineIds } = await makeOrder({
      status: 'lay_buy',
      linesMinor: [5_000_000, 5_000_000],
      paidMinor: 6_000_000,
    });

    await expect(removeLine(id, lineIds[1])).rejects.toMatchObject({
      response: { code: 'ORDER_BELOW_PAID', extraMinor: 1_000_000 },
    });
    // Rolled back: the line is still there.
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM order_custom_items WHERE order_id = $1`,
      [id],
    );
    expect(rows[0].n).toBe(2);
  });

  it('keeps the difference as credit, and the order is then paid in full', async () => {
    const creditBefore = await creditOf(customer);
    const { id, lineIds } = await makeOrder({
      status: 'lay_buy',
      linesMinor: [5_000_000, 5_000_000],
      paidMinor: 6_000_000,
    });

    const res = await removeLine(id, lineIds[1], true);

    expect(res.creditedMinor).toBe(1_000_000);
    expect(await creditOf(customer)).toBe(creditBefore + 1_000_000);
    const ord = await orderOf(id);
    expect(ord.status).toBe('paid');
    expect(ord.paid_at).not.toBeNull();
    const inv = await invoiceOf(id);
    expect(inv.status).toBe('paid');
    expect(Number(inv.paid_minor)).toBe(5_000_000);
  });

  it('allows a cut that still covers what was paid, with no credit', async () => {
    const creditBefore = await creditOf(customer);
    const { id, lineIds } = await makeOrder({
      status: 'lay_buy',
      linesMinor: [7_000_000, 3_000_000],
      paidMinor: 6_000_000,
    });

    const res = await removeLine(id, lineIds[1]);

    expect(res.creditedMinor).toBe(0);
    expect(await creditOf(customer)).toBe(creditBefore);
    expect((await orderOf(id)).status).toBe('lay_buy');
  });

  it('needs a customer to keep anything as credit', async () => {
    const { id, lineIds } = await makeOrder({
      status: 'paid',
      linesMinor: [5_000_000, 5_000_000],
      paidMinor: 10_000_000,
      customerId: null,
    });

    await expect(removeLine(id, lineIds[1], true)).rejects.toThrow(
      /Add a customer/,
    );
  });
});
