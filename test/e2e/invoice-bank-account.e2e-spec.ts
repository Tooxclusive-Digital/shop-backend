/**
 * Which bank account an issued invoice shows, against a real database.
 *
 * A company with two stores, where the second store has its own account,
 * used to show the company's first account on every invoice: LSA home's
 * invoices carried Serene's account and TIN. The invoice's own store's
 * account now wins, then a company-wide one; another store's never does.
 */
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { resolveInvoiceBankAccount } from 'src/domains/billing/invoice/invoice-bank-account';
import { closePool, getPool } from './harness';
import { cleanupTenants, E2E_MARKER } from './fixtures';

describe('invoice bank account', () => {
  let pool: Pool;
  let db: any;
  const companyId = randomUUID();
  const firstStore = randomUUID();
  const secondStore = randomUUID();
  const thirdStore = randomUUID();

  const account = async (
    accountNumber: string,
    storeId: string | null,
    sortOrder: number,
    usableForInvoice = true,
  ) => {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO bank_accounts (id, company_id, store_id, account_name, account_number, bank_name, sort_order, usable_for_invoice)
       VALUES ($1, $2, $3, 'Ivory Lane Ltd', $4, 'Moniepoint MFB', $5, $6)`,
      [id, companyId, storeId, accountNumber, sortOrder, usableForInvoice],
    );
    return id;
  };

  const resolve = (storeId: string | null, bankAccountId?: string) =>
    resolveInvoiceBankAccount(db, { companyId, storeId, bankAccountId }).then(
      (a) => a?.accountNumber ?? null,
    );

  beforeAll(async () => {
    pool = getPool();
    await cleanupTenants(pool);
    db = drizzle(pool, { schema });

    const name = `${E2E_MARKER}-invoice-bank-${randomUUID().slice(0, 8)}`;
    await pool.query(
      `INSERT INTO companies (id, name, slug, is_active) VALUES ($1, $2, $2, true)`,
      [companyId, name],
    );
    for (const [id, store] of [
      [firstStore, 'Ivory Lane'],
      [secondStore, 'Ivory Lane Home'],
      [thirdStore, 'Ivory Lane Outlet'],
    ]) {
      await pool.query(
        `INSERT INTO stores (id, company_id, name, slug, default_currency)
         VALUES ($1, $2, $3, $4, 'NGN')`,
        [id, companyId, store, `${name}-${id.slice(0, 6)}`],
      );
    }

    // The first store's account sorts first, as Serene's did.
    await account('1111111111', firstStore, 0);
    await account('2222222222', secondStore, 1);
    await account('9999999999', null, 2);
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM companies WHERE id = $1`, [companyId]);
    await cleanupTenants(pool);
    await closePool();
  });

  it("takes the invoice's own store's account", async () => {
    expect(await resolve(secondStore)).toBe('2222222222');
    expect(await resolve(firstStore)).toBe('1111111111');
  });

  it("falls back to a company-wide account, never another store's", async () => {
    expect(await resolve(thirdStore)).toBe('9999999999');
  });

  it('keeps an account picked when issuing', async () => {
    const picked = await account('3333333333', null, 5);
    expect(await resolve(secondStore, picked)).toBe('3333333333');
  });

  it('skips accounts not used for invoices', async () => {
    const outlet = randomUUID();
    await pool.query(
      `INSERT INTO stores (id, company_id, name, slug, default_currency)
       VALUES ($1, $2, 'Ivory Lane Pop-up', $3, 'NGN')`,
      [outlet, companyId, `popup-${outlet.slice(0, 8)}`],
    );
    await account('4444444444', outlet, 0, false);
    expect(await resolve(outlet)).toBe('9999999999');
  });

  it('gives an invoice with no store a company-wide account first', async () => {
    expect(await resolve(null)).toBe('9999999999');
  });
});
