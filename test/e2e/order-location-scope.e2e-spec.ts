/**
 * Orders by location: with a scope, a person sees the orders going out
 * from their own locations and the ones with no location yet, in the
 * list, the status counts and the detail; without one (locations.all, the
 * Expo app) everything, as before.
 */
import { randomUUID } from 'crypto';
import { NotFoundException } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { OrdersService } from 'src/domains/commerce/orders/orders.service';
import { closePool, getPool } from './harness';
import { cleanupTenants, seedTwoTenants, TwoTenants } from './fixtures';

describe('orders by location', () => {
  let pool: Pool;
  let service: OrdersService;
  let t: TwoTenants;

  const store = randomUUID();
  const ikeja = randomUUID();
  const lekki = randomUUID();
  const atIkeja = randomUUID();
  const atLekki = randomUUID();
  const unrouted = randomUUID();

  const scope = () => ({ userId: t.a.userId });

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
      `INSERT INTO inventory_locations (id, company_id, store_id, name)
       VALUES ($1, $3, $4, 'Ikeja'), ($2, $3, $4, 'Lekki')`,
      [ikeja, lekki, company, store],
    );
    await pool.query(
      `INSERT INTO orders (id, order_number, company_id, store_id, status, channel,
                           currency, subtotal, discount_total, tax_total,
                           shipping_total, total, origin_inventory_location_id)
       VALUES ($1, 'ORD-1', $4, $5, 'paid', 'manual', 'NGN', 0, 0, 0, 0, 0, $6),
              ($2, 'ORD-2', $4, $5, 'pending_payment', 'manual', 'NGN', 0, 0, 0, 0, 0, $7),
              ($3, 'ORD-3', $4, $5, 'pending_payment', 'online', 'NGN', 0, 0, 0, 0, 0, NULL)`,
      [atIkeja, atLekki, unrouted, company, store, ikeja, lekki],
    );
    // The person works at Ikeja.
    await pool.query(
      `INSERT INTO user_locations (id, company_id, user_id, location_id, is_home)
       VALUES ($1, $2, $3, $4, true)`,
      [randomUUID(), company, t.a.userId, ikeja],
    );
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM orders WHERE id = ANY($1::uuid[])`, [
      [atIkeja, atLekki, unrouted],
    ]);
    await cleanupTenants(pool);
    await closePool();
  });

  const numbers = (rows: { orderNumber: string }[]) =>
    rows.map((r) => r.orderNumber).sort();

  it("lists their locations' orders and unrouted ones", async () => {
    const mine = await service.listOrders(
      t.a.companyId,
      { storeId: store } as any,
      scope(),
    );
    expect(numbers(mine.rows as any)).toEqual(['ORD-1', 'ORD-3']);
    expect(mine.count).toBe(2);

    const all = await service.listOrders(t.a.companyId, {
      storeId: store,
    } as any);
    expect(numbers(all.rows as any)).toEqual(['ORD-1', 'ORD-2', 'ORD-3']);
  });

  it('counts only what they can see', async () => {
    const mine = await service.getStatusCounts(t.a.companyId, store, scope());
    expect(mine).toEqual({
      all: 2,
      byStatus: { paid: 1, pending_payment: 1 },
    });
    expect((await service.getStatusCounts(t.a.companyId, store)).all).toBe(3);
  });

  it("hides another location's order", async () => {
    await expect(
      service.getOrder(t.a.companyId, atLekki, scope()),
    ).rejects.toBeInstanceOf(NotFoundException);
    const mine = (await service.getOrder(
      t.a.companyId,
      atIkeja,
      scope(),
    )) as any;
    expect(mine.orderNumber).toBe('ORD-1');
    expect(
      ((await service.getOrder(t.a.companyId, atLekki)) as any).orderNumber,
    ).toBe('ORD-2');
  });
});
