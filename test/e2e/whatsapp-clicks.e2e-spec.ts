/**
 * WhatsApp clicks on the website stats, against a real database: visits
 * that clicked through to the store's WhatsApp (each visit once), all the
 * clicks, their share of visits, and the pages they came from. Only this
 * company and store, and only in the range.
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

describe('WhatsApp clicks on the website stats', () => {
  let pool: Pool;
  let dash: DashboardAnalyticsService;
  let t: TwoTenants;
  const store = randomUUID();
  const otherStore = randomUUID();

  const from = new Date('2026-11-01T00:00:00Z');
  const to = new Date('2026-11-08T00:00:00Z');
  const inRange = new Date('2026-11-03T12:00:00Z');

  const visit = (companyId: string, storeId: string, sessionId: string) =>
    pool.query(
      `INSERT INTO storefront_sessions (id, company_id, store_id, session_id, first_seen_at, last_seen_at)
       VALUES ($1, $2, $3, $4, $5, $5)`,
      [randomUUID(), companyId, storeId, sessionId, inRange],
    );

  const click = (
    companyId: string,
    storeId: string,
    sessionId: string,
    path: string,
    at = inRange,
  ) =>
    pool.query(
      `INSERT INTO storefront_events (id, company_id, store_id, session_id, event, path, title, ts)
       VALUES ($1, $2, $3, $4, 'whatsapp_click', $5, $6, $7)`,
      [randomUUID(), companyId, storeId, sessionId, path, `Page ${path}`, at],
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
    // No cache: compute every time.
    const cache = {
      getOrSetVersioned: (_c: string, _k: string[], fn: () => unknown) => fn(),
    };
    dash = new DashboardAnalyticsService(db as any, cache as any);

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

    // Four visits; two went to WhatsApp, one of them twice.
    for (const s of ['s1', 's2', 's3', 's4'])
      await visit(t.a.companyId, store, s);
    await click(t.a.companyId, store, 's1', '/products/bath-towel');
    await click(t.a.companyId, store, 's1', '/products/bath-towel');
    await click(t.a.companyId, store, 's2', '/contact');

    // Not counted: before the range, another store, another company.
    await click(
      t.a.companyId,
      store,
      's3',
      '/contact',
      new Date('2026-10-20T00:00:00Z'),
    );
    await click(t.a.companyId, otherStore, 's9', '/contact');
    await click(t.b.companyId, store, 's1', '/contact').catch(() => null);
  });

  afterAll(async () => {
    await cleanup();
    await closePool();
  });

  it('counts each visit once, every click, and the share of visits', async () => {
    const res = await dash.whatsappClicks({
      companyId: t.a.companyId,
      storeId: store,
      from,
      to,
    });

    expect(res.sessions).toBe(2);
    expect(res.clicks).toBe(3);
    expect(res.visits).toBe(4);
    expect(res.rate).toBeCloseTo(0.5);
  });

  it('lists the pages the clicks came from, most visits first', async () => {
    const res = await dash.whatsappClicks({
      companyId: t.a.companyId,
      storeId: store,
      from,
      to,
    });

    expect(res.pages).toEqual([
      {
        path: '/products/bath-towel',
        title: 'Page /products/bath-towel',
        clicks: 2,
        sessions: 1,
      },
      { path: '/contact', title: 'Page /contact', clicks: 1, sessions: 1 },
    ]);
  });

  it('covers every store when none is picked', async () => {
    const res = await dash.whatsappClicks({
      companyId: t.a.companyId,
      storeId: null,
      from,
      to,
    });
    expect(res.sessions).toBe(3);
    expect(res.clicks).toBe(4);
  });
});
