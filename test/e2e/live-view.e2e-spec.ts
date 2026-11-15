/**
 * Live view, against a real database: who is on the website right now
 * (seen in the last 5 minutes), the stage each visitor is at, the pages
 * they're on, and the latest cart / checkout / purchase activity. Only this
 * company and store, and only recent.
 */
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { DashboardAnalyticsService } from 'src/domains/analytics/services/dashboard-analytics.service';
import { closePool, getPool } from './harness';
import {
  cleanupTenants,
  E2E_MARKER,
  seedTwoTenants,
  TwoTenants,
} from './fixtures';

describe('Live view', () => {
  let pool: Pool;
  let dash: DashboardAnalyticsService;
  let t: TwoTenants;
  const store = randomUUID();
  const otherStore = randomUUID();

  const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);

  const visit = (
    sessionId: string,
    lastPath: string,
    seen = minutesAgo(1),
    opts: { companyId?: string; storeId?: string } = {},
  ) =>
    pool.query(
      `INSERT INTO storefront_sessions (id, company_id, store_id, session_id, first_seen_at, last_seen_at, last_path)
       VALUES ($1, $2, $3, $4, $5, $5, $6)`,
      [
        randomUUID(),
        opts.companyId ?? t.a.companyId,
        opts.storeId ?? store,
        sessionId,
        seen,
        lastPath,
      ],
    );

  const event = (
    sessionId: string,
    name: string,
    at: Date,
    path = '/',
    opts: { storeId?: string; meta?: object; title?: string } = {},
  ) =>
    pool.query(
      `INSERT INTO storefront_events (id, company_id, store_id, session_id, event, path, title, ts, meta)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        randomUUID(),
        t.a.companyId,
        opts.storeId ?? store,
        sessionId,
        name,
        path,
        opts.title ?? null,
        at,
        opts.meta ? JSON.stringify(opts.meta) : null,
      ],
    );

  const cleanup = async () => {
    const companies = `(SELECT id FROM companies WHERE name LIKE $1)`;
    for (const table of ['storefront_events', 'storefront_sessions']) {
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
    dash = new DashboardAnalyticsService(db as any, {} as any);

    t = await seedTwoTenants(pool);
    for (const [id, slug] of [
      [store, 'ivory'],
      [otherStore, 'ivory-kids'],
    ]) {
      await pool.query(
        `INSERT INTO stores (id, company_id, name, slug, default_currency)
         VALUES ($1, $2, 'Ivory Lane', $3, 'NGN')`,
        [id, t.a.companyId, `${slug}-${id.slice(0, 6)}`],
      );
    }

    // On the website right now (seen in the last 5 minutes):
    // browser: page views only.
    await visit('browser', '/');
    await event('browser', 'page_view', minutesAgo(1), '/', {
      title: 'Ivory Lane',
    });
    // carter: added to cart an hour ago, still has it.
    await visit('carter', '/products/bath-towel');
    await event(
      'carter',
      'add_to_cart',
      minutesAgo(60),
      '/products/bath-towel',
      {
        meta: { slug: 'bath-towel', quantity: 1 },
      },
    );
    await event('carter', 'page_view', minutesAgo(2), '/products/bath-towel', {
      title: 'Bath Towel',
    });
    // payer: added, then started checkout 3 minutes ago.
    await visit('payer', '/checkout');
    await event(
      'payer',
      'add_to_cart',
      minutesAgo(10),
      '/products/bath-towel',
      {
        meta: { slug: 'bath-towel', quantity: 2 },
      },
    );
    await event('payer', 'begin_checkout', minutesAgo(3), '/checkout');
    // buyer: bought 2 minutes ago.
    await visit('buyer', '/order/thank-you');
    await event('buyer', 'add_to_cart', minutesAgo(20), '/products/robe');
    await event('buyer', 'begin_checkout', minutesAgo(8), '/checkout');
    await event('buyer', 'purchase', minutesAgo(2), '/order/thank-you');
    // returner: bought this morning, now browsing again (not "purchased").
    await visit('returner', '/products/bath-towel');
    await event('returner', 'add_to_cart', minutesAgo(300), '/products/robe');
    await event('returner', 'purchase', minutesAgo(290), '/order/thank-you');

    // Not live: seen 10 minutes ago, another store, another company.
    await visit('gone', '/', minutesAgo(10));
    await visit('elsewhere', '/', minutesAgo(1), { storeId: otherStore });
    await visit('stranger', '/', minutesAgo(1), { companyId: t.b.companyId });
  });

  afterAll(async () => {
    await cleanup();
    await closePool();
  });

  it('counts visitors seen in the last 5 minutes, at their furthest step', async () => {
    const res = await dash.live({ companyId: t.a.companyId, storeId: store });

    expect(res.windowMinutes).toBe(5);
    expect(res.visitors).toBe(5);
    expect(res.stages).toEqual({
      browsing: 2, // browser, returner (bought hours ago)
      cart: 1, // carter
      checkingOut: 1, // payer
      purchased: 1, // buyer
    });
  });

  it('lists the pages live visitors are on, most first, with titles', async () => {
    const res = await dash.live({ companyId: t.a.companyId, storeId: store });

    expect(res.pages[0]).toEqual({
      path: '/products/bath-towel',
      title: 'Bath Towel',
      visitors: 2,
    });
    expect(res.pages.map((p) => p.path).sort()).toEqual(
      ['/', '/checkout', '/order/thank-you', '/products/bath-towel'].sort(),
    );
  });

  it('shows the last 30 minutes of cart, checkout and purchase activity, newest first', async () => {
    const res = await dash.live({ companyId: t.a.companyId, storeId: store });

    expect(res.activity.map((a) => a.event)).toEqual([
      'purchase', // buyer, 2 min
      'begin_checkout', // payer, 3 min
      'begin_checkout', // buyer, 8 min
      'add_to_cart', // payer, 10 min
      'add_to_cart', // buyer, 20 min
    ]);
    expect(res.activity[3].product).toBe('bath-towel');
  });

  it('covers every store when none is picked', async () => {
    const res = await dash.live({ companyId: t.a.companyId, storeId: null });
    expect(res.visitors).toBe(6);
  });
});
