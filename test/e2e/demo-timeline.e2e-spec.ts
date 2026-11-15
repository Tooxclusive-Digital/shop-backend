/**
 * The public demo's timeline (src/domains/demo/seed/demo-timeline.ts),
 * against a real database: what each story writes moves back to its date,
 * a timestamp written in a later story moves with that story, dates on a
 * row keep their distance from it, and nothing outside the company or
 * before the first story moves.
 */
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { DemoTimeline } from 'src/domains/demo/seed/demo-timeline';
import { closePool, getPool } from './harness';
import { cleanupTenants, seedTwoTenants, TwoTenants } from './fixtures';

const SECONDS = 1000;

describe('Demo timeline', () => {
  let pool: Pool;
  let t: TwoTenants;

  const note = (
    companyId: string,
    readAt: string | null = null,
  ): Promise<string> =>
    pool
      .query(
        `INSERT INTO notifications (id, company_id, type, title, read_at)
         VALUES ($1, $2, 'test', 'Timeline', ${readAt ?? 'NULL'})
         RETURNING id`,
        [randomUUID(), companyId],
      )
      .then((r) => r.rows[0].id as string);

  const row = (id: string) =>
    pool
      .query(`SELECT created_at, read_at FROM notifications WHERE id = $1`, [
        id,
      ])
      .then((r) => r.rows[0] as { created_at: Date; read_at: Date | null });

  const near = (actual: Date | null, expected: Date) => {
    expect(actual).not.toBeNull();
    expect(Math.abs(actual!.getTime() - expected.getTime())).toBeLessThan(
      5 * SECONDS,
    );
  };

  beforeAll(async () => {
    pool = getPool();
    await cleanupTenants(pool);
    t = await seedTwoTenants(pool);
  });

  afterAll(async () => {
    await pool.query(
      `DELETE FROM storefront_events WHERE company_id = ANY($1)`,
      [[t.a.companyId, t.b.companyId]],
    );
    await cleanupTenants(pool, t);
    await closePool();
  });

  it('moves each story back to its date, and nothing else', async () => {
    const db = drizzle(pool, { schema }) as any;
    const timeline = new DemoTimeline(db);
    const first = DemoTimeline.lagos(10, 9, 0);
    const second = DemoTimeline.lagos(5, 14, 30);

    // Written before the timeline starts: stays put.
    const before = await note(t.a.companyId);
    const beforeAt = (await row(before)).created_at;

    // Story one: a row with a date two days after it was written.
    const dated = await timeline.at<string>(first, () =>
      note(t.a.companyId, `now() + interval '2 days'`),
    );

    // Story two: touches the earlier row, writes an event (a table with no
    // created_at), and another company writes at the same moment.
    const eventId = randomUUID();
    const otherCompany = await timeline.at<string>(second, async () => {
      await pool.query(
        `UPDATE notifications SET read_at = now() WHERE id = $1`,
        [before],
      );
      await pool.query(
        `INSERT INTO storefront_events (id, company_id, session_id, event, ts)
         VALUES ($1, $2, 'sf_test', 'page_view', now())`,
        [eventId, t.a.companyId],
      );
      return note(t.b.companyId);
    });
    const otherAt = (await row(otherCompany)).created_at;

    await timeline.apply(t.a.companyId);

    const a = await row(before);
    near(a.created_at, beforeAt);
    near(a.read_at, second);

    const b = await row(dated);
    near(b.created_at, first);
    near(b.read_at, new Date(first.getTime() + 2 * 86_400 * SECONDS));

    const ev = await pool.query(
      `SELECT ts FROM storefront_events WHERE id = $1`,
      [eventId],
    );
    near(ev.rows[0].ts, second);

    near((await row(otherCompany)).created_at, otherAt);
  });

  it('works out Lagos dates', () => {
    const d = DemoTimeline.lagos(0, 9, 30);
    // 09:30 in Lagos is 08:30 UTC, all year.
    expect(d.getUTCHours()).toBe(8);
    expect(d.getUTCMinutes()).toBe(30);
  });
});
