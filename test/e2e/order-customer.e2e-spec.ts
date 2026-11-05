/**
 * An order's details carry its customer, against a real database.
 *
 * In-store and till sales usually have no address on the order, so the
 * order page had nothing to show for who the order is for, and each client
 * looked the customer up itself. The order now brings the customer's
 * contact details and default addresses with it.
 */
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { OrdersService } from 'src/domains/commerce/orders/orders.service';
import { closePool, getPool } from './harness';
import { cleanupTenants, seedTwoTenants, TwoTenants } from './fixtures';

describe('order details carry the customer', () => {
  let pool: Pool;
  let service: OrdersService;
  let t: TwoTenants;

  const store = randomUUID();
  const withAddress = randomUUID();
  const withoutAddress = randomUUID();
  const noCustomerOrder = randomUUID();
  const adaeze = randomUUID();
  const tunde = randomUUID();

  beforeAll(async () => {
    pool = getPool();
    await cleanupTenants(pool);
    // Only the database is touched by these reads.
    service = Reflect.construct(OrdersService, [
      drizzle(pool, { schema }),
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
    ]) as OrdersService;
    t = await seedTwoTenants(pool);
    const company = t.a.companyId;

    await pool.query(
      `INSERT INTO stores (id, company_id, name, slug, default_currency)
       VALUES ($1, $2, 'Ivory Lane', $3, 'NGN')`,
      [store, company, `ivory-${store.slice(0, 8)}`],
    );
    await pool.query(
      `INSERT INTO customers (id, company_id, display_name, first_name, last_name, billing_email, phone)
       VALUES ($1, $3, 'Adaeze Okafor', 'Adaeze', 'Okafor', 'adaeze@example.test', '08030000001'),
              ($2, $3, 'Tunde Bakare', NULL, NULL, NULL, '08030000002')`,
      [adaeze, tunde, company],
    );
    await pool.query(
      `INSERT INTO customer_addresses (id, company_id, customer_id, first_name, last_name, line1, city, state, country, phone, is_default_shipping)
       VALUES ($1, $2, $3, 'Adaeze', 'Okafor', '12 Admiralty Way', 'Lekki', 'Lagos', 'Nigeria', '08030000001', true)`,
      [randomUUID(), company, adaeze],
    );
    await pool.query(
      `INSERT INTO orders (id, order_number, company_id, store_id, status, channel,
                           currency, subtotal, discount_total, tax_total,
                           shipping_total, total, customer_id)
       VALUES ($1, 'ORD-C1', $4, $5, 'paid', 'pos', 'NGN', 0, 0, 0, 0, 0, $6),
              ($2, 'ORD-C2', $4, $5, 'paid', 'pos', 'NGN', 0, 0, 0, 0, 0, $7),
              ($3, 'ORD-C3', $4, $5, 'paid', 'pos', 'NGN', 0, 0, 0, 0, 0, NULL)`,
      [
        withAddress,
        withoutAddress,
        noCustomerOrder,
        company,
        store,
        adaeze,
        tunde,
      ],
    );
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM orders WHERE id = ANY($1::uuid[])`, [
      [withAddress, withoutAddress, noCustomerOrder],
    ]);
    await cleanupTenants(pool, t);
    await closePool();
  });

  it("brings the customer's contact and default address", async () => {
    const order = (await service.getOrder(t.a.companyId, withAddress)) as any;

    expect(order.customer).toMatchObject({
      id: adaeze,
      displayName: 'Adaeze Okafor',
      firstName: 'Adaeze',
      lastName: 'Okafor',
      email: 'adaeze@example.test',
      phone: '08030000001',
    });
    expect(order.customer.defaultShippingAddress).toMatchObject({
      firstName: 'Adaeze',
      address1: '12 Admiralty Way',
      city: 'Lekki',
      state: 'Lagos',
      country: 'Nigeria',
    });
    // No billing address saved: billing falls back to shipping.
    expect(order.customer.defaultBillingAddress).toEqual(
      order.customer.defaultShippingAddress,
    );
  });

  it('brings a customer with no address on file', async () => {
    const order = (await service.getOrder(
      t.a.companyId,
      withoutAddress,
    )) as any;

    expect(order.customer).toMatchObject({
      id: tunde,
      displayName: 'Tunde Bakare',
      email: null,
      phone: '08030000002',
      defaultShippingAddress: null,
      defaultBillingAddress: null,
    });
  });

  it('has no customer when the sale had none', async () => {
    const order = (await service.getOrder(
      t.a.companyId,
      noCustomerOrder,
    )) as any;
    expect(order.customer).toBeNull();
  });
});
