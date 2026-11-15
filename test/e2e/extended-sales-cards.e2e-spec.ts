/**
 * Analytics → Sales cards, against a real database: gross sales,
 * discounts, net sales and average order are all kobo (the page divides
 * by 100), converted per order. Two orders: one with its *_minor columns
 * filled in (kobo), and a website order from before they were, with 0
 * there and only the naira columns.
 */
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { DashboardExtendedAnalyticsService } from 'src/domains/analytics/services/dashboard-extended-analytics.service';
import { closePool, getPool } from './harness';
import { cleanupTenants, seedTwoTenants, TwoTenants } from './fixtures';

describe('Analytics sales cards: money in kobo', () => {
  let pool: Pool;
  let t: TwoTenants;
  let service: DashboardExtendedAnalyticsService;
  const storeId = randomUUID();
  const day = new Date(Date.now() - 2 * 86_400_000);

  const order = async (o: {
    subtotal: number;
    discount: number;
    total: number;
    minor: boolean;
  }) => {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO orders (id, order_number, company_id, store_id, status, channel, currency,
         subtotal, discount_total, tax_total, shipping_total, total,
         subtotal_minor, discount_total_minor, total_minor,
         fulfilled_at, created_at)
       VALUES ($1, $2, $3, $4, 'fulfilled', 'pos', 'NGN',
         $5, $6, 0, $12, $7, $8, $9, $10, $11, $11)`,
      [
        id,
        `ORD-${id.slice(0, 6)}`,
        t.a.companyId,
        storeId,
        o.subtotal,
        o.discount,
        o.total,
        o.minor ? o.subtotal * 100 : 0,
        o.minor ? o.discount * 100 : 0,
        o.minor ? o.total * 100 : 0,
        day,
        o.total - o.subtotal + o.discount, // delivery
      ],
    );
  };

  beforeAll(async () => {
    pool = getPool();
    await cleanupTenants(pool);
    t = await seedTwoTenants(pool);
    await pool.query(
      `INSERT INTO stores (id, company_id, name, slug, default_currency)
       VALUES ($1, $2, 'Ivory Lane', $3, 'NGN')`,
      [storeId, t.a.companyId, `ivory-${storeId.slice(0, 6)}`],
    );
    const db = drizzle(pool, { schema });
    const cache = {
      getOrSetVersioned: (_c: string, _k: unknown, fn: () => unknown) => fn(),
    };
    service = new DashboardExtendedAnalyticsService(db as any, cache as any);

    // ₦74,000 less ₦7,400 discount, kobo columns filled in.
    await order({ subtotal: 74000, discount: 7400, total: 66600, minor: true });
    // ₦20,000 plus ₦3,500 delivery, an older website order: *_minor are 0.
    await order({ subtotal: 20000, discount: 0, total: 23500, minor: false });
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM orders WHERE company_id = $1`, [
      t.a.companyId,
    ]);
    await cleanupTenants(pool, t);
    await closePool();
  });

  it('counts every order, in kobo, discounts included', async () => {
    const cards = await service.extendedSalesCards({
      companyId: t.a.companyId,
      storeId,
      from: new Date(Date.now() - 7 * 86_400_000),
      to: new Date(),
    });

    // Gross: ₦74,000 + ₦20,000 (the older order isn't dropped).
    expect(cards.grossSalesMinor.current).toBe(94_000_00);
    // Discounts: ₦7,400, not 7,400 kobo.
    expect(cards.discountTotalMinor.current).toBe(7_400_00);
    expect(cards.netSalesMinor.current).toBe(86_600_00);
    // Average order: (₦66,600 + ₦23,500) / 2.
    expect(cards.aov.current).toBe(45_050_00);
  });
});
