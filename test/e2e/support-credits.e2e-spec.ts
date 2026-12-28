/**
 * Credits from the support app, against a real database: added and taken
 * back by hand, added along with a recorded payment, and a purchase that
 * never completed settled by asking Paystack.
 */
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { PlatformBillingService } from 'src/domains/platform/services/platform-billing.service';
import { CreditService } from 'src/domains/subscriptions/credits/credits.service';
import { CreditTopupService } from 'src/domains/subscriptions/services/credit-topup.service';
import { closePool, getPool } from './harness';
import { cleanupTenants, seedTwoTenants, TwoTenants } from './fixtures';

// ESM-only, which jest can't load; nothing here starts a purchase.
jest.mock('nanoid', () => ({ nanoid: () => 'E2E' }));

describe('Support credits', () => {
  let pool: Pool;
  let t: TwoTenants;
  let billing: PlatformBillingService;
  let topups: CreditTopupService;
  const owner = randomUUID();
  const viewer = randomUUID();
  const plan = randomUUID();
  const cache = { bumpCompanyVersion: jest.fn() };
  const paystack = { verifyTransaction: jest.fn() };

  const purchase = async (companyId: string) => {
    const id = randomUUID();
    const reference = `TOPUP-E2E-${id}`;
    await pool.query(
      `INSERT INTO credit_topup_requests (id, company_id, credits, amount_ngn, status, paystack_reference)
       VALUES ($1, $2, 1000, 3000, 'pending', $3)`,
      [id, companyId, reference],
    );
    return { id, reference };
  };

  const openInvoice = async (companyId: string) => {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO subscription_invoices (id, company_id, type, status, amount_ngn, period_start, period_end)
       VALUES ($1, $2, 'subscription', 'open', 50000, now(), now() + interval '30 days')`,
      [id, companyId],
    );
    return id;
  };

  beforeAll(async () => {
    pool = getPool();
    await cleanupTenants(pool);
    t = await seedTwoTenants(pool);

    for (const [id, role] of [
      [owner, 'owner'],
      [viewer, 'viewer'],
    ]) {
      await pool.query(
        `INSERT INTO admin_users (id, email, password_hash, name, role)
         VALUES ($1, $2, 'not-a-real-hash', 'E2E', $3)`,
        [id, `${id}@example.test`, role],
      );
    }
    await pool.query(
      `INSERT INTO subscription_plans (id, name, monthly_price_ngn, annual_price_ngn, monthly_credits, features)
       VALUES ($1, $2, 50000, 500000, 700, '{}')`,
      [plan, `E2E ${plan.slice(0, 8)}`],
    );
    await pool.query(
      `INSERT INTO company_subscriptions (id, company_id, plan_id, status, billing_cycle)
       VALUES ($1, $2, $3, 'active', 'quarterly')`,
      [randomUUID(), t.a.companyId, plan],
    );

    const db = drizzle(pool, { schema }) as any;
    const credits = new CreditService(db, cache as any);
    topups = new CreditTopupService(
      db,
      credits,
      paystack as any,
      { logAction: jest.fn() } as any,
      cache as any,
    );
    billing = new PlatformBillingService(
      db,
      cache as any,
      credits,
      topups,
      paystack as any,
    );
  });

  beforeEach(async () => {
    const ids = [t.a.companyId, t.b.companyId];
    for (const table of [
      'subscription_invoices',
      'credit_topup_requests',
      'credit_transactions',
      'credit_balance',
    ]) {
      await pool.query(`DELETE FROM ${table} WHERE company_id = ANY($1)`, [
        ids,
      ]);
    }
    paystack.verifyTransaction.mockReset();
  });

  afterAll(async () => {
    const ids = [t.a.companyId, t.b.companyId];
    for (const table of ['audit_logs', 'company_subscriptions']) {
      await pool.query(`DELETE FROM ${table} WHERE company_id = ANY($1)`, [
        ids,
      ]);
    }
    await pool.query(`DELETE FROM subscription_plans WHERE id = $1`, [plan]);
    await pool.query(`DELETE FROM admin_users WHERE id = ANY($1)`, [
      [owner, viewer],
    ]);
    await cleanupTenants(pool, t);
    await closePool();
  });

  const change = (
    direction: 'add' | 'remove',
    amount: number,
    actorId = owner,
  ) =>
    billing.changeCredits(t.a.companyId, {
      actorId,
      direction,
      amount,
      reason: 'Paid by transfer',
    });

  it('adds credits, with who and why in the history', async () => {
    const result = await change('add', 500);

    expect(result.credits).toMatchObject({ balance: 500, lifetime: 500 });
    expect(result.credits.recent[0]).toMatchObject({
      type: 'topup',
      amount: 500,
      balanceAfter: 500,
      note: 'Paid by transfer',
    });
    expect(result.history[0]).toMatchObject({
      action: 'add_credits',
      details: '500 credits: Paid by transfer',
      byName: 'E2E',
    });
  });

  it('takes a mistake back off the lifetime total, so it never reads as used', async () => {
    await change('add', 500);
    const result = await change('remove', 200);

    expect(result.credits).toMatchObject({ balance: 300, lifetime: 300 });
    expect(result.credits.recent[0]).toMatchObject({
      type: 'adjustment',
      amount: -200,
    });
  });

  it("won't take more than they have left", async () => {
    await change('add', 100);
    await expect(change('remove', 101)).rejects.toThrow('only have 100');
    await expect(
      billing.changeCredits(t.b.companyId, {
        actorId: owner,
        direction: 'remove',
        amount: 1,
        reason: 'No balance yet',
      }),
    ).rejects.toThrow('only have 0');
  });

  it('refuses anyone who is not an owner', async () => {
    await expect(change('add', 100, viewer)).rejects.toThrow('Only an owner');
    expect((await billing.getBilling(t.a.companyId)).credits.balance).toBe(0);
  });

  it('keeps every top-up when several land at once', async () => {
    await Promise.all([
      change('add', 10),
      change('add', 20),
      change('add', 30),
    ]);
    const { credits } = await billing.getBilling(t.a.companyId);
    expect(credits).toMatchObject({ balance: 60, lifetime: 60 });
  });

  it("adds the plan's credits for the whole cycle with a payment, only when asked", async () => {
    const pay = async (addPlanCredits?: boolean) =>
      billing.recordPayment(t.a.companyId, await openInvoice(t.a.companyId), {
        actorId: owner,
        paidAt: new Date().toISOString().slice(0, 10),
        addPlanCredits,
      });

    expect((await pay()).credits).toMatchObject({
      balance: 0,
      planCredits: 2100,
    });
    const result = await pay(true);
    expect(result.credits.balance).toBe(2100);
    expect(result.history[0].details).toContain('2,100 plan credits added');
  });

  it("gives a payment a reference, unless the bank's own is typed", async () => {
    const pay = async (reference?: string, number?: string) => {
      const id = await openInvoice(t.a.companyId);
      if (number) {
        await pool.query(
          'UPDATE subscription_invoices SET number = $1 WHERE id = $2',
          [number, id],
        );
      }
      const { invoices } = await billing.recordPayment(t.a.companyId, id, {
        actorId: owner,
        paidAt: '2026-12-01',
        reference,
      });
      return invoices.find((i) => i.id === id)?.reference;
    };

    expect(await pay('', 'E2E-0001')).toBe('TRF-E2E-0001');
    expect(await pay()).toMatch(/^TRF-[0-9A-F]{8}$/);
    expect(await pay('BANK-77', 'E2E-0002')).toBe('BANK-77');
  });

  it('adds nothing when the payment itself is refused', async () => {
    const invoice = await openInvoice(t.a.companyId);
    const input = {
      actorId: owner,
      paidAt: '2026-12-01',
      addPlanCredits: true,
    };
    await billing.recordPayment(t.a.companyId, invoice, input);
    await expect(
      billing.recordPayment(t.a.companyId, invoice, input),
    ).rejects.toThrow('This invoice is paid');
    expect((await billing.getBilling(t.a.companyId)).credits.balance).toBe(
      2100,
    );
  });

  describe('a purchase that never completed', () => {
    const paid = { verified: true, status: 'success', amountNGN: 3000 };

    it('adds the credits and an invoice once, if Paystack took the money', async () => {
      const { id, reference } = await purchase(t.a.companyId);
      paystack.verifyTransaction.mockResolvedValue(paid);

      const check = () =>
        billing.checkTopup(t.a.companyId, id, { actorId: owner });
      expect(await check()).toEqual({
        added: true,
        cancelled: false,
        paystackStatus: 'success',
      });
      // The webhook turning up late, and a second click.
      await topups.confirm(reference);
      await check();

      const result = await billing.getBilling(t.a.companyId);
      expect(result.credits.balance).toBe(1000);
      expect(result.credits.unfinished).toHaveLength(0);
      expect(
        result.invoices.filter((i) => i.type === 'credit_topup'),
      ).toHaveLength(1);
      expect(result.history[0].action).toBe('confirm_topup');
    });

    it('cancels one they never paid, and still adds the credits if they pay later', async () => {
      const { id, reference } = await purchase(t.a.companyId);
      paystack.verifyTransaction.mockResolvedValue({
        verified: false,
        status: 'abandoned',
        amountNGN: 3000,
      });

      expect(
        await billing.checkTopup(t.a.companyId, id, { actorId: owner }),
      ).toEqual({
        added: false,
        cancelled: true,
        paystackStatus: 'abandoned',
      });
      const { credits, history } = await billing.getBilling(t.a.companyId);
      expect(credits.balance).toBe(0);
      expect(credits.unfinished).toHaveLength(0);
      expect(history[0].action).toBe('cancel_topup');

      await topups.confirm(reference);
      const after = await billing.getBilling(t.a.companyId);
      expect(after.credits.balance).toBe(1000);
    });

    it('leaves one that is still going through', async () => {
      const { id } = await purchase(t.a.companyId);
      paystack.verifyTransaction.mockResolvedValue({
        verified: false,
        status: 'ongoing',
        amountNGN: 3000,
      });

      expect(
        await billing.checkTopup(t.a.companyId, id, { actorId: owner }),
      ).toMatchObject({ added: false, cancelled: false });
      const { credits } = await billing.getBilling(t.a.companyId);
      expect(credits.unfinished).toHaveLength(1);
    });

    it('refuses a payment smaller than the price', async () => {
      const { id } = await purchase(t.a.companyId);
      paystack.verifyTransaction.mockResolvedValue({ ...paid, amountNGN: 100 });
      await expect(
        billing.checkTopup(t.a.companyId, id, { actorId: owner }),
      ).rejects.toThrow('Add the right credits by hand');
    });

    it("can't be reached from another merchant's page", async () => {
      const { id } = await purchase(t.b.companyId);
      await expect(
        billing.checkTopup(t.a.companyId, id, { actorId: owner }),
      ).rejects.toThrow('not found');
      expect(paystack.verifyTransaction).not.toHaveBeenCalled();
    });
  });
});
