/**
 * An order's audit trail says who did each thing, against a real database.
 */
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { OrdersService } from 'src/domains/commerce/orders/orders.service';
import { closePool, getPool } from './harness';
import { cleanupTenants, seedTwoTenants, TwoTenants } from './fixtures';

describe('order events carry who did them', () => {
  let pool: Pool;
  let service: OrdersService;
  let t: TwoTenants;

  const store = randomUUID();
  const order = randomUUID();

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
      `UPDATE users SET first_name = 'Amaka', last_name = 'Okoye' WHERE id = $1`,
      [t.a.userId],
    );
    await pool.query(
      `INSERT INTO orders (id, order_number, company_id, store_id, status, channel,
                           currency, subtotal, discount_total, tax_total,
                           shipping_total, total)
       VALUES ($1, 'ORD-E1', $2, $3, 'draft', 'manual', 'NGN', 0, 0, 0, 0, 0)`,
      [order, company, store],
    );
    await pool.query(
      `INSERT INTO order_events (id, company_id, order_id, type, actor_user_id, message)
       VALUES ($1, $4, $6, 'item_added', $5, 'Added item Wool rug x1'),
              ($2, $4, $6, 'status_changed', NULL, 'Invoice created'),
              ($3, $4, $6, 'item_removed', $7, 'Removed item Wool rug')`,
      [
        randomUUID(),
        randomUUID(),
        randomUUID(),
        company,
        t.a.userId,
        order,
        t.b.userId,
      ],
    );
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM order_events WHERE order_id = $1`, [order]);
    await pool.query(`DELETE FROM orders WHERE id = $1`, [order]);
    await cleanupTenants(pool, t);
    await closePool();
  });

  const event = async (type: string) => {
    const found = (await service.getOrder(t.a.companyId, order)) as any;
    return found.events.find((e: any) => e.type === type);
  };

  it('names the person who did it', async () => {
    const e = await event('item_added');
    expect(e.actorName).toBe('Amaka Okoye');
    expect(e.actorUserId).toBe(t.a.userId);
    expect(e.message).toBe('Added item Wool rug x1');
  });

  it('names nobody when no staff member did it', async () => {
    expect((await event('status_changed')).actorName).toBeNull();
  });

  it("won't name someone from another company", async () => {
    expect((await event('item_removed')).actorName).toBeNull();
  });
});
