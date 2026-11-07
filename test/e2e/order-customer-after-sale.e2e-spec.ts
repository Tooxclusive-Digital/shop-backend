/**
 * Adding a customer to an order after the sale, against a real database.
 *
 * A till can forget the customer. The order page couldn't add one: a
 * finished order was refused, a customer needed a saved address, and any
 * change voided the invoice and started a draft that had to be reissued. A
 * finished or till sale now just records who it was for, and an invoice that
 * has gone out keeps its number, status and payments and bills the new
 * customer. Loyalty stays out of it: the money was already taken.
 */
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { InvoiceService } from 'src/domains/billing/invoice/invoice.service';
import { ManualOrdersService } from 'src/domains/commerce/orders/manual-orders.service';
import { OrdersService } from 'src/domains/commerce/orders/orders.service';
import { closePool, getPool } from './harness';
import { cleanupTenants, seedTwoTenants, TwoTenants } from './fixtures';

describe('adding a customer after the sale', () => {
  let pool: Pool;
  let orders: OrdersService;
  let manual: ManualOrdersService;
  let syncInvoiceAfterItems: jest.Mock;
  let t: TwoTenants;
  let company: string;

  const store = randomUUID();
  const otherStore = randomUUID();
  const adaeze = randomUUID();
  const tunde = randomUUID();
  const elsewhere = randomUUID();
  const address = randomUUID();
  const orderIds: string[] = [];

  const addOrder = async (
    status: string,
    opts: {
      channel?: string;
      customerId?: string;
      shippingTotal?: number;
    } = {},
  ) => {
    const id = randomUUID();
    orderIds.push(id);
    await pool.query(
      `INSERT INTO orders (id, order_number, company_id, store_id, status, channel,
                           currency, subtotal, discount_total, tax_total,
                           shipping_total, total, customer_id)
       VALUES ($1, $2, $3, $4, $5, $6, 'NGN', 50000, 0, 0, $7, 50000, $8)`,
      [
        id,
        `ORD-${id.slice(0, 8)}`,
        company,
        store,
        status,
        opts.channel ?? 'pos',
        opts.shippingTotal ?? 0,
        opts.customerId ?? null,
      ],
    );
    return id;
  };

  const addInvoice = async (
    orderId: string,
    status: string,
    opts: { customerId?: string; snapshot?: unknown } = {},
  ) => {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO invoices (id, company_id, store_id, order_id, currency, status, type, number,
                             customer_id, customer_snapshot,
                             subtotal_minor, total_minor, paid_minor, balance_minor)
       VALUES ($1, $2, $3, $4, 'NGN', $5, 'invoice', $6, $7, $8, 5000000, 5000000, 5000000, 0)`,
      [
        id,
        company,
        store,
        orderId,
        status,
        `INV-${id.slice(0, 8)}`,
        opts.customerId ?? null,
        opts.snapshot ? JSON.stringify(opts.snapshot) : null,
      ],
    );
    return id;
  };

  const orderRow = async (id: string) =>
    (await pool.query(`SELECT * FROM orders WHERE id = $1`, [id])).rows[0];

  const invoicesFor = async (orderId: string) =>
    (await pool.query(`SELECT * FROM invoices WHERE order_id = $1`, [orderId]))
      .rows;

  const attach = async (orderId: string, customerId: string) => {
    await orders.updateCustomerAndShipping(company, orderId, { customerId });
    await manual.syncInvoiceCustomer(company, orderId);
  };

  beforeAll(async () => {
    pool = getPool();
    await cleanupTenants(pool);
    t = await seedTwoTenants(pool);
    company = t.a.companyId;

    const db = drizzle(pool, { schema }) as any;
    const cache = { bumpCompanyVersion: async () => undefined };

    orders = Reflect.construct(OrdersService, [
      db,
      cache,
      ...new Array(9).fill({}),
    ]) as OrdersService;

    const invoiceService = Object.assign(
      Object.create(InvoiceService.prototype),
      { db },
    );
    syncInvoiceAfterItems = jest.fn().mockResolvedValue(null);
    manual = Object.assign(Object.create(ManualOrdersService.prototype), {
      db,
      cache,
      invoiceService,
      syncInvoiceAfterItems,
    });

    await pool.query(
      `INSERT INTO stores (id, company_id, name, slug, default_currency)
       VALUES ($1, $3, 'Ivory Lane', $4, 'NGN'),
              ($2, $3, 'Ivory Lane Abuja', $5, 'NGN')`,
      [
        store,
        otherStore,
        company,
        `ivory-${store.slice(0, 8)}`,
        `abuja-${otherStore.slice(0, 8)}`,
      ],
    );
    await pool.query(
      `INSERT INTO customers (id, company_id, store_id, display_name, first_name, last_name, billing_email, phone)
       VALUES ($1, $4, NULL, 'Adaeze Okafor', 'Adaeze', 'Okafor', 'adaeze@example.test', '08030000001'),
              ($2, $4, NULL, 'Tunde Bakare', NULL, NULL, NULL, '08030000002'),
              ($3, $4, $5, 'Abuja Regular', NULL, NULL, NULL, '08030000003')`,
      [adaeze, tunde, elsewhere, company, otherStore],
    );
    await pool.query(
      `INSERT INTO customer_addresses (id, company_id, customer_id, first_name, last_name, line1, city, state, country, is_default_shipping, is_default_billing)
       VALUES ($1, $2, $3, 'Adaeze', 'Okafor', '12 Admiralty Way', 'Lekki', 'Lagos', 'Nigeria', true, true)`,
      [address, company, adaeze],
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

  describe('a finished till sale', () => {
    it('takes a customer with no saved address', async () => {
      const order = await addOrder('fulfilled');

      await attach(order, tunde);

      expect(await orderRow(order)).toMatchObject({
        customer_id: tunde,
        status: 'fulfilled',
        shipping_address: null,
        billing_address: null,
      });
    });

    it('notes it in the order history', async () => {
      const order = await addOrder('fulfilled');

      await attach(order, tunde);
      await attach(order, adaeze);

      const events = await pool.query(
        `SELECT type, message FROM order_events WHERE order_id = $1 ORDER BY created_at`,
        [order],
      );
      expect(events.rows).toEqual([
        { type: 'customer_updated', message: 'Customer added: Tunde Bakare' },
        {
          type: 'customer_updated',
          message: 'Customer changed to Adaeze Okafor',
        },
      ]);
    });

    it('keeps its invoice and bills the customer, with nothing to reissue', async () => {
      const order = await addOrder('fulfilled');
      const invoiceId = await addInvoice(order, 'paid', {
        snapshot: { name: 'Walk-in customer' },
      });
      const [before] = await invoicesFor(order);

      await attach(order, adaeze);

      const after = await invoicesFor(order);
      expect(after).toHaveLength(1);
      expect(after[0]).toMatchObject({
        id: invoiceId,
        status: 'paid',
        number: before.number,
        total_minor: before.total_minor,
        paid_minor: before.paid_minor,
        balance_minor: before.balance_minor,
        customer_id: adaeze,
      });
      expect(after[0].customer_snapshot).toMatchObject({
        name: 'Adaeze Okafor',
        email: 'adaeze@example.test',
        address: expect.stringContaining('12 Admiralty Way'),
      });
      expect(syncInvoiceAfterItems).not.toHaveBeenCalled();
    });

    it('can change the customer on the same invoice', async () => {
      const order = await addOrder('fulfilled', { customerId: adaeze });
      const invoiceId = await addInvoice(order, 'paid', {
        customerId: adaeze,
        snapshot: { name: 'Adaeze Okafor' },
      });

      await attach(order, tunde);

      const [invoice] = await invoicesFor(order);
      expect(invoice).toMatchObject({
        id: invoiceId,
        status: 'paid',
        customer_id: tunde,
      });
      expect(invoice.customer_snapshot).toMatchObject({
        name: 'Tunde Bakare',
        phone: '08030000002',
      });
    });

    it('earns no loyalty points', async () => {
      const order = await addOrder('fulfilled');
      await addInvoice(order, 'paid');

      await attach(order, adaeze);

      const ledger = await pool.query(
        `SELECT 1 FROM loyalty_ledger WHERE customer_id = $1`,
        [adaeze],
      );
      const balance = await pool.query(
        `SELECT 1 FROM loyalty_balances WHERE customer_id = $1`,
        [adaeze],
      );
      expect(ledger.rows).toEqual([]);
      expect(balance.rows).toEqual([]);
    });

    it('stays without an invoice if it never had one', async () => {
      const order = await addOrder('fulfilled');

      await attach(order, adaeze);

      expect(await invoicesFor(order)).toEqual([]);
      expect(syncInvoiceAfterItems).not.toHaveBeenCalled();
    });

    it('leaves a voided invoice alone', async () => {
      const order = await addOrder('fulfilled');
      await addInvoice(order, 'void');

      await attach(order, adaeze);

      const [invoice] = await invoicesFor(order);
      expect(invoice).toMatchObject({ status: 'void', customer_id: null });
      expect(syncInvoiceAfterItems).not.toHaveBeenCalled();
    });

    it('refunded sales can still say who they were for', async () => {
      const order = await addOrder('refunded');

      await attach(order, adaeze);

      expect(await orderRow(order)).toMatchObject({ customer_id: adaeze });
    });
  });

  describe('what it still refuses', () => {
    it('a cancelled order', async () => {
      const order = await addOrder('cancelled');

      await expect(
        orders.updateCustomerAndShipping(company, order, {
          customerId: adaeze,
        }),
      ).rejects.toThrow('cannot be changed for this order status');
    });

    it("another store's customer", async () => {
      const order = await addOrder('fulfilled');

      await expect(
        orders.updateCustomerAndShipping(company, order, {
          customerId: elsewhere,
        }),
      ).rejects.toThrow('does not belong to this store');
    });

    it('an address asked for by a customer who has none', async () => {
      const order = await addOrder('pending_payment', { channel: 'manual' });

      await expect(
        orders.updateCustomerAndShipping(company, order, {
          customerId: tunde,
          shippingAddressId: address,
        }),
      ).rejects.toThrow('Customer has no saved addresses');
    });
  });

  describe('an order still in progress', () => {
    it('takes the customer and their address, and keeps its fee', async () => {
      const order = await addOrder('pending_payment', {
        channel: 'manual',
        shippingTotal: 1500,
      });

      await attach(order, adaeze);

      const row = await orderRow(order);
      expect(row.customer_id).toBe(adaeze);
      expect(row.shipping_address).toMatchObject({ city: 'Lekki' });
      expect(Number(row.shipping_total)).toBe(1500);
    });

    it('takes a customer with no address and keeps its own', async () => {
      const order = await addOrder('pending_payment', { channel: 'manual' });

      await attach(order, tunde);

      expect(await orderRow(order)).toMatchObject({
        customer_id: tunde,
        shipping_address: null,
      });
    });

    it('updates a draft the usual way', async () => {
      const order = await addOrder('pending_payment', { channel: 'manual' });
      await addInvoice(order, 'draft');

      await attach(order, adaeze);

      expect(syncInvoiceAfterItems).toHaveBeenCalledWith(company, order);
    });

    it('bills the customer on an issued invoice instead of voiding it', async () => {
      const order = await addOrder('pending_payment', { channel: 'manual' });
      const invoiceId = await addInvoice(order, 'issued');

      await attach(order, adaeze);

      const after = await invoicesFor(order);
      expect(after).toHaveLength(1);
      expect(after[0]).toMatchObject({
        id: invoiceId,
        status: 'issued',
        customer_id: adaeze,
      });
      expect(syncInvoiceAfterItems).not.toHaveBeenCalled();
    });
  });
});
