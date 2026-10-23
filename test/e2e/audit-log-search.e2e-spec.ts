/**
 * The admin audit log, paged from the server: the total covers every
 * matching entry rather than one page, search reaches who/what/details,
 * pages follow on without gaps, and another company's entries never show.
 */
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { AuditService, MAX_PAGE_SIZE } from 'src/domains/audit/audit.service';
import { closePool, getPool } from './harness';
import { cleanupTenants, seedTwoTenants, TwoTenants } from './fixtures';

describe('audit log search', () => {
  let pool: Pool;
  let audit: AuditService;
  let t: TwoTenants;
  const start = new Date('2026-10-01T09:00:00.000Z').getTime();

  // 130 entries for company A — more than the old fixed 50 and more than
  // one default page — and a handful for company B with the same words.
  const ENTRIES = 130;

  beforeAll(async () => {
    pool = getPool();
    await cleanupTenants(pool);
    audit = new AuditService(drizzle(pool, { schema }) as any);
    t = await seedTwoTenants(pool);

    await pool.query(
      `UPDATE users SET first_name = 'Amaka', last_name = 'Obi' WHERE id = $1`,
      [t.a.userId],
    );

    for (let i = 0; i < ENTRIES; i++) {
      await pool.query(
        `INSERT INTO audit_logs (id, timestamp, user_id, company_id, entity, action, details)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          randomUUID(),
          new Date(start + i * 60_000),
          i % 10 === 0 ? null : t.a.userId, // some entries outlive their user
          t.a.companyId,
          i % 2 ? 'product' : 'order',
          i % 2 ? 'update' : 'create',
          i === 7 ? 'Applied 100%_off code' : `Entry ${i}`,
        ],
      );
    }
    for (let i = 0; i < 5; i++) {
      await pool.query(
        `INSERT INTO audit_logs (id, timestamp, user_id, company_id, entity, action, details)
         VALUES ($1, $2, $3, $4, 'product', 'update', $5)`,
        [
          randomUUID(),
          new Date(start + i * 1000),
          t.b.userId,
          t.b.companyId,
          `Entry ${i}`,
        ],
      );
    }
  });

  afterAll(async () => {
    await cleanupTenants(pool);
    await closePool();
  });

  it('counts every entry, not just the page', async () => {
    const page = await audit.searchAuditLogs(t.a.companyId, { limit: 50 });
    expect(page.items).toHaveLength(50);
    expect(page.total).toBe(ENTRIES);
  });

  it('returns a page as large as the table asks for, up to the cap', async () => {
    const all = await audit.searchAuditLogs(t.a.companyId, { limit: 500 });
    expect(all.items).toHaveLength(ENTRIES);

    const capped = await audit.searchAuditLogs(t.a.companyId, {
      limit: MAX_PAGE_SIZE + 500,
    });
    expect(capped.limit).toBe(MAX_PAGE_SIZE);
  });

  it('pages newest first with no gaps or repeats', async () => {
    const seen: string[] = [];
    for (let offset = 0; offset < ENTRIES; offset += 40) {
      const page = await audit.searchAuditLogs(t.a.companyId, {
        limit: 40,
        offset,
      });
      seen.push(...page.items.map((r) => r.id));
    }
    expect(new Set(seen).size).toBe(ENTRIES);

    const first = await audit.searchAuditLogs(t.a.companyId, { limit: 2 });
    expect(new Date(first.items[0].timestamp).getTime()).toBeGreaterThan(
      new Date(first.items[1].timestamp).getTime(),
    );
  });

  it('searches the user, the action, the entity and the details', async () => {
    const byUser = await audit.searchAuditLogs(t.a.companyId, {
      search: 'amaka obi',
    });
    expect(byUser.total).toBe(ENTRIES - ENTRIES / 10);

    const byAction = await audit.searchAuditLogs(t.a.companyId, {
      search: 'CREATE',
    });
    expect(byAction.total).toBe(ENTRIES / 2);

    const byDetails = await audit.searchAuditLogs(t.a.companyId, {
      search: 'Entry 12',
    });
    expect(byDetails.items.map((r) => r.details)).toEqual(
      expect.arrayContaining(['Entry 12', 'Entry 120', 'Entry 121']),
    );
  });

  it('matches % and _ literally', async () => {
    const page = await audit.searchAuditLogs(t.a.companyId, {
      search: '100%_off',
    });
    expect(page.items.map((r) => r.details)).toEqual(['Applied 100%_off code']);
  });

  it('never returns another company’s entries', async () => {
    const b = await audit.searchAuditLogs(t.b.companyId, { search: 'Entry' });
    expect(b.total).toBe(5);

    const a = await audit.searchAuditLogs(t.a.companyId, { limit: 1000 });
    expect(a.items.every((r) => r.id)).toBe(true);
    expect(a.total).toBe(ENTRIES);
  });
});
