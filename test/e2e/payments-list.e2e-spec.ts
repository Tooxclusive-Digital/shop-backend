/**
 * Admin's Payments Received list, paged from the server: the total covers
 * every matching payment rather than one page, pages follow on without
 * gaps, each payment names its customer (Bill To, linked customer or a
 * guest's address) and search reaches it as well as the order #, invoice #
 * and reference, a
 * store's list includes payments on its invoices that have no order, and
 * without withCount the endpoint still returns the bare array the Expo app
 * reads.
 */
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { PaymentService } from 'src/domains/billing/payment/services/payment.service';
import { closePool, getPool } from './harness';
import {
  cleanupTenants,
  E2E_MARKER,
  seedTwoTenants,
  TwoTenants,
} from './fixtures';

describe('payments list', () => {
  let pool: Pool;
  let service: PaymentService;
  let t: TwoTenants;
  const storeA = randomUUID();
  const storeA2 = randomUUID();
  const storeB = randomUUID();
  const customerId = randomUUID();
  const start = new Date('2026-10-01T09:00:00.000Z').getTime();

  // More than one page, all in store A, all at the same moment so only
  // the id keeps the order stable between pages.
  const ORDER_PAYMENTS = 120;

  type Page = { rows: { id: string }[]; count: number };
  const page = (filter: Record<string, unknown>) =>
    service.listPayments(t.a.companyId, {
      storeId: storeA,
      withCount: true,
      ...filter,
    }) as Promise<Page>;

  const insertStore = (id: string, companyId: string, name: string) =>
    pool.query(
      `INSERT INTO stores (id, company_id, name, slug, default_currency)
       VALUES ($1, $2, $3, $4, 'NGN')`,
      [id, companyId, name, `${name}-${id.slice(0, 8)}`],
    );

  const insertOrderPayment = async (
    companyId: string,
    storeId: string,
    orderNumber: string,
    opts: {
      customerId?: string;
      reference?: string;
      shippingAddress?: Record<string, string>;
      at: Date;
    },
  ) => {
    const orderId = randomUUID();
    await pool.query(
      `INSERT INTO orders (id, order_number, company_id, store_id, customer_id, shipping_address, status, channel, currency, subtotal, discount_total, tax_total, shipping_total, total)
       VALUES ($1, $2, $3, $4, $5, $6, 'paid', 'manual', 'NGN', 0, 0, 0, 0, 0)`,
      [
        orderId,
        orderNumber,
        companyId,
        storeId,
        opts.customerId ?? null,
        opts.shippingAddress ?? null,
      ],
    );
    await pool.query(
      `INSERT INTO payments (id, company_id, order_id, method, currency, amount_minor, status, reference, created_at)
       VALUES ($1, $2, $3, 'bank_transfer', 'NGN', 5000, 'succeeded', $4, $5)`,
      [randomUUID(), companyId, orderId, opts.reference ?? null, opts.at],
    );
  };

  // Payments, invoices and orders restrict deleting their company, so they
  // go first, for this run and any earlier one that stopped half way.
  const cleanup = async () => {
    for (const table of ['payments', 'invoices', 'orders']) {
      await pool.query(
        `DELETE FROM ${table} WHERE company_id IN
           (SELECT id FROM companies WHERE name LIKE $1)`,
        [`${E2E_MARKER}-%`],
      );
    }
    await cleanupTenants(pool);
  };

  beforeAll(async () => {
    pool = getPool();
    await cleanup();
    // Listing only reads the database; the rest of the service's
    // dependencies are for recording payments.
    service = Reflect.construct(PaymentService, [
      drizzle(pool, { schema }),
    ]) as PaymentService;
    t = await seedTwoTenants(pool);

    await insertStore(storeA, t.a.companyId, 'Ivory Lane');
    await insertStore(storeA2, t.a.companyId, 'Ivory Lane Abuja');
    await insertStore(storeB, t.b.companyId, 'Greysteed');
    await pool.query(
      `INSERT INTO customers (id, company_id, display_name, type, is_active)
       VALUES ($1, $2, 'Chidinma Okeke', 'individual', true)`,
      [customerId, t.a.companyId],
    );

    const sameMoment = new Date(start);
    for (let i = 0; i < ORDER_PAYMENTS; i++) {
      await insertOrderPayment(
        t.a.companyId,
        storeA,
        `ORD-${String(1000 + i)}`,
        {
          at: sameMoment,
          customerId: i === 5 ? customerId : undefined,
          reference: i === 9 ? 'GTB-TRF-7781' : undefined,
          shippingAddress:
            i === 12
              ? { firstName: 'Tunde', lastName: 'Bakare', city: 'Lagos' }
              : undefined,
        },
      );
    }

    // An invoice with no order (e.g. billed straight to a client).
    const invoiceId = randomUUID();
    await pool.query(
      `INSERT INTO invoices (id, company_id, store_id, currency, status, type, number, customer_snapshot)
       VALUES ($1, $2, $3, 'NGN', 'paid', 'invoice', 'INV-000101', $4)`,
      [invoiceId, t.a.companyId, storeA, { name: 'Bola Adeyemi' }],
    );
    await pool.query(
      `INSERT INTO payments (id, company_id, invoice_id, method, currency, amount_minor, status, created_at)
       VALUES ($1, $2, $3, 'cash', 'NGN', 9000, 'succeeded', $4)`,
      [randomUUID(), t.a.companyId, invoiceId, new Date(start + 60_000)],
    );

    // Another store of the same company, and another company that reuses
    // the order numbers.
    await insertOrderPayment(t.a.companyId, storeA2, 'ORD-1000', {
      at: new Date(start),
    });
    await insertOrderPayment(t.b.companyId, storeB, 'ORD-1001', {
      at: new Date(start),
    });
  });

  afterAll(async () => {
    await cleanup();
    await closePool();
  });

  it('still returns a bare array without withCount', async () => {
    const rows = await service.listPayments(t.a.companyId, {
      storeId: storeA,
      limit: 50,
    });
    expect(Array.isArray(rows)).toBe(true);
    expect(rows).toHaveLength(50);
  });

  it("counts every one of the store's payments, not just the page", async () => {
    const first = await page({ limit: 50 });
    expect(first.rows).toHaveLength(50);
    expect(first.count).toBe(ORDER_PAYMENTS + 1);
  });

  it('pages newest first with no gaps or repeats', async () => {
    const seen: string[] = [];
    for (let offset = 0; offset < ORDER_PAYMENTS + 1; offset += 50) {
      const p = await page({ limit: 50, offset });
      seen.push(...p.rows.map((r) => r.id));
    }
    expect(seen).toHaveLength(ORDER_PAYMENTS + 1);
    expect(new Set(seen).size).toBe(ORDER_PAYMENTS + 1);

    const [newest] = (await page({ limit: 1 })).rows as any[];
    expect(newest.invoiceNumber).toBe('INV-000101');
  });

  it('keeps other stores and other companies out', async () => {
    const all = await service.listPayments(t.a.companyId, { withCount: true });
    expect((all as Page).count).toBe(ORDER_PAYMENTS + 2);

    const abuja = await page({ storeId: storeA2 });
    expect(abuja.count).toBe(1);
  });

  it('names who paid', async () => {
    const { rows } = await page({ limit: 500 });
    const nameOf = (match: (r: any) => boolean) =>
      (rows as any[]).find(match)?.customerName;
    expect(nameOf((r) => r.orderNumber === 'ORD-1005')).toBe('Chidinma Okeke');
    expect(
      (rows as any[]).find((r) => r.orderNumber === 'ORD-1005').customerId,
    ).toBe(customerId);
    expect(nameOf((r) => r.invoiceNumber === 'INV-000101')).toBe(
      'Bola Adeyemi',
    );
    expect(nameOf((r) => r.orderNumber === 'ORD-1012')).toBe('Tunde Bakare');
    expect(nameOf((r) => r.orderNumber === 'ORD-1013')).toBeNull();
  });

  it('searches the order #, invoice #, reference and customer', async () => {
    expect((await page({ q: 'ord-1001' })).count).toBe(1);
    expect((await page({ q: 'ORD-10' })).count).toBe(100);
    expect((await page({ q: 'INV-000101' })).count).toBe(1);
    expect((await page({ q: 'trf-7781' })).count).toBe(1);
    expect((await page({ q: 'chidinma' })).count).toBe(1);
    expect((await page({ q: 'bola ade' })).count).toBe(1);
    expect((await page({ q: 'tunde bakare' })).count).toBe(1);
    expect((await page({ q: '  ' })).count).toBe(ORDER_PAYMENTS + 1);
    expect((await page({ q: 'no such payment' })).count).toBe(0);
  });
});
