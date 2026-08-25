/**
 * Two-tenant fixtures for cross-tenant isolation tests.
 *
 * Seeds two structurally identical companies (A and B) so every assertion
 * can ask the same question: does a caller authenticated as A ever see,
 * modify, or delete anything belonging to B?
 *
 * Cleanup: every fixture row hangs off a `companies` row, and the schema
 * carries `onDelete: 'cascade'` from company down through 95 tables, so
 * deleting the two seeded companies removes everything this file created.
 * See `cleanupTenants`.
 */
import { Pool } from 'pg';
import { randomUUID } from 'crypto';

export interface SeededTenant {
  companyId: string;
  companyName: string;
  roleId: string;
  userId: string;
  userEmail: string;
}

export interface TwoTenants {
  a: SeededTenant;
  b: SeededTenant;
}

/** Marks every fixture row so cleanup can find them even after a crash. */
export const E2E_MARKER = 'e2e-xtenant';

async function seedTenant(pool: Pool, label: string): Promise<SeededTenant> {
  const companyId = randomUUID();
  const roleId = randomUUID();
  const userId = randomUUID();
  const suffix = randomUUID().slice(0, 8);
  const companyName = `${E2E_MARKER}-${label}-${suffix}`;
  const userEmail = `${E2E_MARKER}-${label}-${suffix}@example.test`;

  await pool.query(
    `INSERT INTO companies (id, name, slug, is_active)
     VALUES ($1, $2, $3, true)`,
    [companyId, companyName, `${companyName}`],
  );

  await pool.query(
    `INSERT INTO company_roles (id, company_id, name, is_system)
     VALUES ($1, $2, 'owner', true)`,
    [roleId, companyId],
  );

  await pool.query(
    `INSERT INTO users (id, email, password, company_id, company_role_id, is_verified, is_active)
     VALUES ($1, $2, 'not-a-real-hash', $3, $4, true, true)`,
    [userId, userEmail, companyId, roleId],
  );

  return { companyId, companyName, roleId, userId, userEmail };
}

export async function seedTwoTenants(pool: Pool): Promise<TwoTenants> {
  return {
    a: await seedTenant(pool, 'a'),
    b: await seedTenant(pool, 'b'),
  };
}

/**
 * Deletes the seeded companies; cascades remove all descendant rows.
 *
 * Also sweeps any company left behind by an earlier interrupted run — the
 * E2E_MARKER name prefix makes those identifiable, so a crashed suite can
 * never accumulate fixtures in the test database.
 */
export async function cleanupTenants(
  pool: Pool,
  tenants?: TwoTenants,
): Promise<number> {
  if (tenants) {
    await pool.query(`DELETE FROM companies WHERE id = ANY($1)`, [
      [tenants.a.companyId, tenants.b.companyId],
    ]);
  }

  const swept = await pool.query(
    `DELETE FROM companies WHERE name LIKE $1 RETURNING id`,
    [`${E2E_MARKER}-%`],
  );
  return swept.rowCount ?? 0;
}
