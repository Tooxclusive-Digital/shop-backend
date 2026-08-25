/**
 * Cross-tenant isolation.
 *
 * The property under test: for a tenant-scoped table, a query carrying
 * company A's id must never read, update, or delete a row owned by B —
 * even when the caller supplies B's primary key.
 *
 * This is written against the database rather than through HTTP because the
 * risk lives in the WHERE clause: tenant scoping here is a convention applied
 * by hand ~1,160 times, with no shared repository or row-level security
 * enforcing it. These tests encode the contract each of those call sites is
 * expected to honour, and demonstrate the failure mode when one does not.
 */
import { Pool } from 'pg';
import { randomUUID } from 'crypto';
import { getPool, closePool } from './harness';
import { seedTwoTenants, cleanupTenants, TwoTenants } from './fixtures';

describe('cross-tenant isolation', () => {
  let pool: Pool;
  let t: TwoTenants;

  // A customer owned by tenant B, used as the "victim" row throughout.
  let bCustomerId: string;

  beforeAll(async () => {
    pool = getPool();
    await cleanupTenants(pool);
    t = await seedTwoTenants(pool);

    bCustomerId = randomUUID();
    await pool.query(
      `INSERT INTO customers (id, company_id, display_name, billing_email, type, is_active)
       VALUES ($1, $2, 'B Customer', 'b-customer@example.test', 'individual', true)`,
      [bCustomerId, t.b.companyId],
    );
  });

  afterAll(async () => {
    await cleanupTenants(pool, t);
    await closePool();
  });

  describe('reads', () => {
    it('a company-scoped SELECT does not return another tenant row', async () => {
      const r = await pool.query(
        `SELECT id FROM customers WHERE company_id = $1 AND id = $2`,
        [t.a.companyId, bCustomerId],
      );
      expect(r.rowCount).toBe(0);
    });

    it('the same row IS visible to its owning tenant', async () => {
      const r = await pool.query(
        `SELECT id FROM customers WHERE company_id = $1 AND id = $2`,
        [t.b.companyId, bCustomerId],
      );
      expect(r.rowCount).toBe(1);
    });

    it("a tenant's list query never includes another tenant's rows", async () => {
      const r = await pool.query(
        `SELECT company_id FROM customers WHERE company_id = $1`,
        [t.a.companyId],
      );
      expect(r.rows.every((x) => x.company_id === t.a.companyId)).toBe(true);
      expect(r.rows.some((x) => x.company_id === t.b.companyId)).toBe(false);
    });

    /**
     * Demonstrates the failure mode this harness exists to catch: the same
     * lookup with the company predicate omitted happily returns B's row.
     * Any call site that forgets `eq(table.companyId, companyId)` behaves
     * exactly like this.
     */
    it('an id-only SELECT (missing the company predicate) leaks across tenants', async () => {
      const r = await pool.query(
        `SELECT company_id FROM customers WHERE id = $1`,
        [bCustomerId],
      );
      expect(r.rowCount).toBe(1);
      expect(r.rows[0].company_id).toBe(t.b.companyId);
      expect(r.rows[0].company_id).not.toBe(t.a.companyId);
    });
  });

  describe('writes', () => {
    it('a company-scoped UPDATE cannot modify another tenant row', async () => {
      const r = await pool.query(
        `UPDATE customers SET display_name = 'hacked'
         WHERE company_id = $1 AND id = $2 RETURNING id`,
        [t.a.companyId, bCustomerId],
      );
      expect(r.rowCount).toBe(0);

      const check = await pool.query(
        `SELECT display_name FROM customers WHERE id = $1`,
        [bCustomerId],
      );
      expect(check.rows[0].display_name).toBe('B Customer');
    });

    it('a company-scoped DELETE cannot remove another tenant row', async () => {
      const r = await pool.query(
        `DELETE FROM customers WHERE company_id = $1 AND id = $2 RETURNING id`,
        [t.a.companyId, bCustomerId],
      );
      expect(r.rowCount).toBe(0);

      const check = await pool.query(
        `SELECT count(*)::int AS n FROM customers WHERE id = $1`,
        [bCustomerId],
      );
      expect(check.rows[0].n).toBe(1);
    });

    it('the owning tenant CAN update its own row', async () => {
      const r = await pool.query(
        `UPDATE customers SET display_name = 'B Renamed'
         WHERE company_id = $1 AND id = $2 RETURNING display_name`,
        [t.b.companyId, bCustomerId],
      );
      expect(r.rowCount).toBe(1);
      expect(r.rows[0].display_name).toBe('B Renamed');

      await pool.query(
        `UPDATE customers SET display_name = 'B Customer' WHERE id = $1`,
        [bCustomerId],
      );
    });
  });

  describe('users and roles', () => {
    it("a tenant cannot read another tenant's users", async () => {
      const r = await pool.query(
        `SELECT id FROM users WHERE company_id = $1 AND id = $2`,
        [t.a.companyId, t.b.userId],
      );
      expect(r.rowCount).toBe(0);
    });

    it("a tenant cannot read another tenant's roles", async () => {
      const r = await pool.query(
        `SELECT id FROM company_roles WHERE company_id = $1 AND id = $2`,
        [t.a.companyId, t.b.roleId],
      );
      expect(r.rowCount).toBe(0);
    });

    it('each seeded user resolves to exactly its own company', async () => {
      const a = await pool.query(`SELECT company_id FROM users WHERE id = $1`, [
        t.a.userId,
      ]);
      const b = await pool.query(`SELECT company_id FROM users WHERE id = $1`, [
        t.b.userId,
      ]);
      expect(a.rows[0].company_id).toBe(t.a.companyId);
      expect(b.rows[0].company_id).toBe(t.b.companyId);
      expect(a.rows[0].company_id).not.toBe(b.rows[0].company_id);
    });
  });

  describe('cascade containment', () => {
    it("deleting one tenant leaves the other tenant's data intact", async () => {
      const scratch = await seedTwoTenants(pool);
      const victimId = randomUUID();
      await pool.query(
        `INSERT INTO customers (id, company_id, display_name, type, is_active)
         VALUES ($1, $2, 'survivor', 'individual', true)`,
        [victimId, scratch.b.companyId],
      );

      await pool.query(`DELETE FROM companies WHERE id = $1`, [
        scratch.a.companyId,
      ]);

      const survived = await pool.query(
        `SELECT count(*)::int AS n FROM customers WHERE id = $1`,
        [victimId],
      );
      expect(survived.rows[0].n).toBe(1);

      const goneUsers = await pool.query(
        `SELECT count(*)::int AS n FROM users WHERE company_id = $1`,
        [scratch.a.companyId],
      );
      expect(goneUsers.rows[0].n).toBe(0);

      await cleanupTenants(pool, scratch);
    });
  });
});
