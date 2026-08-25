/**
 * Proves the suite leaves no trace in the database.
 *
 * This is the guarantee the whole harness rests on: fixtures are seeded,
 * asserted against, then removed — including after a crashed run.
 */
import { Pool } from 'pg';
import { getPool, closePool } from './harness';
import {
  seedTwoTenants,
  cleanupTenants,
  E2E_MARKER,
  TwoTenants,
} from './fixtures';

describe('e2e fixture lifecycle', () => {
  let pool: Pool;

  beforeAll(() => {
    pool = getPool();
  });

  afterAll(async () => {
    await cleanupTenants(pool);
    await closePool();
  });

  const countMarked = async (table: string, col = 'company_id') => {
    const r = await pool.query(
      `SELECT count(*)::int AS n FROM "${table}" WHERE ${col} IN
         (SELECT id FROM companies WHERE name LIKE $1)`,
      [`${E2E_MARKER}-%`],
    );
    return r.rows[0].n as number;
  };

  const countCompanies = async () => {
    const r = await pool.query(
      `SELECT count(*)::int AS n FROM companies WHERE name LIKE $1`,
      [`${E2E_MARKER}-%`],
    );
    return r.rows[0].n as number;
  };

  it('starts from a database with no fixture residue', async () => {
    await cleanupTenants(pool);
    expect(await countCompanies()).toBe(0);
  });

  it('seeds two isolated tenants', async () => {
    const t: TwoTenants = await seedTwoTenants(pool);

    expect(t.a.companyId).not.toBe(t.b.companyId);
    expect(await countCompanies()).toBe(2);
    expect(await countMarked('users')).toBe(2);
    expect(await countMarked('company_roles')).toBe(2);

    await cleanupTenants(pool, t);
  });

  it('removes every seeded row on cleanup, including cascaded children', async () => {
    const t = await seedTwoTenants(pool);
    expect(await countCompanies()).toBe(2);
    expect(await countMarked('users')).toBe(2);

    await cleanupTenants(pool, t);

    // Companies gone, and the cascade took users/roles with them.
    expect(await countCompanies()).toBe(0);
    const users = await pool.query(
      `SELECT count(*)::int AS n FROM users WHERE email LIKE $1`,
      [`${E2E_MARKER}-%`],
    );
    expect(users.rows[0].n).toBe(0);
    const roles = await pool.query(
      `SELECT count(*)::int AS n FROM company_roles WHERE id = ANY($1)`,
      [[t.a.roleId, t.b.roleId]],
    );
    expect(roles.rows[0].n).toBe(0);
  });

  it('sweeps orphans left by an interrupted run', async () => {
    // Simulate a crash: seed, then never call cleanup with the handle.
    await seedTwoTenants(pool);
    expect(await countCompanies()).toBe(2);

    // A later run's cleanup finds them by marker and removes them.
    const swept = await cleanupTenants(pool);
    expect(swept).toBeGreaterThanOrEqual(2);
    expect(await countCompanies()).toBe(0);
  });

  it('touches nothing outside the fixture marker', async () => {
    const before = await pool.query(
      `SELECT count(*)::int AS n FROM companies WHERE name NOT LIKE $1`,
      [`${E2E_MARKER}-%`],
    );
    const t = await seedTwoTenants(pool);
    await cleanupTenants(pool, t);
    const after = await pool.query(
      `SELECT count(*)::int AS n FROM companies WHERE name NOT LIKE $1`,
      [`${E2E_MARKER}-%`],
    );
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });
});
