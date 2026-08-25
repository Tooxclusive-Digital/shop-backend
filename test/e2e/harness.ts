/**
 * Shared setup for the cross-tenant e2e suite.
 *
 * Loads .env.test (never the app's .env, which points at a remote database),
 * asserts the target is a local *_test database, and hands out a pg Pool.
 */
import { config as loadEnv } from 'dotenv';
import { join } from 'path';
import { Pool } from 'pg';
import { assertSafeTestDatabase } from './assert-safe-test-db';

let pool: Pool | undefined;

export function loadTestEnv(): string {
  // override:true so a stale DATABASE_URL already in the shell (e.g. the
  // developer's normal .env exported into their session) cannot win.
  loadEnv({ path: join(__dirname, '..', '..', '.env.test'), override: true });
  return assertSafeTestDatabase();
}

export function getPool(): Pool {
  if (!pool) {
    const connectionString = loadTestEnv();
    pool = new Pool({ connectionString, ssl: false, max: 4 });
  }
  return pool;
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = undefined;
  }
}

/** Counts rows for a company across the tenant-scoped tables we assert on. */
export async function countCompanyRows(
  p: Pool,
  companyId: string,
  tables: string[],
): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of tables) {
    const r = await p.query(
      `SELECT count(*)::int AS n FROM "${t}" WHERE company_id = $1`,
      [companyId],
    );
    out[t] = r.rows[0].n;
  }
  return out;
}
