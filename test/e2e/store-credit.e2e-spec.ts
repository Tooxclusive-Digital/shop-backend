/**
 * Store credit against a real database (docs/store-credit/plan.md):
 * - credit added by hand, with or without money received (money received
 *   also records a payment, so cash reports see it);
 * - spending it as a payment method, capped at the balance;
 * - two tills spending the same credit at once: only one succeeds;
 * - paying more than is owed: refused, unless the extra is kept as credit,
 *   in which case the payment is recorded at the full amount received.
 */
import { randomUUID } from 'crypto';
import { BadRequestException } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { StoreCreditService } from 'src/domains/customers/store-credit/store-credit.service';
import { PaymentService } from 'src/domains/billing/payment/services/payment.service';
import { closePool, getPool } from './harness';
import {
  cleanupTenants,
  E2E_MARKER,
  seedTwoTenants,
  TwoTenants,
} from './fixtures';

describe('store credit', () => {
  let pool: Pool;
  let credit: StoreCreditService;
  let paymentsService: PaymentService;
  let t: TwoTenants;
  const emailSend = jest.fn().mockResolvedValue(undefined);

  const storeId = randomUUID();
  const rasak = randomUUID();
  const walkIn = randomUUID();

  const actor = () =>
    ({ id: t.a.userId, companyId: t.a.companyId, firstName: 'Amaka' }) as any;

  const balance = async (customerId: string) => {
    const { rows } = await pool.query(
      `SELECT store_credit_minor,
              (SELECT coalesce(sum(amount_minor), 0) FROM store_credit_entries WHERE customer_id = $1) AS ledger
         FROM customers WHERE id = $1`,
      [customerId],
    );
    // The cached balance always matches the entries behind it.
    expect(Number(rows[0].store_credit_minor)).toBe(Number(rows[0].ledger));
    return Number(rows[0].store_credit_minor);
  };

  const newOrder = async (totalMinor: number, customerId: string | null) => {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO orders (id, company_id, store_id, order_number, status, channel, currency,
                           subtotal, discount_total, tax_total, shipping_total, total, total_minor, customer_id)
       VALUES ($1, $2, $3, $4, 'pending_payment', 'manual', 'NGN', $5, 0, 0, 0, $5, $6, $7)`,
      [
        id,
        t.a.companyId,
        storeId,
        `SC-${id.slice(0, 6)}`,
        (totalMinor / 100).toFixed(2),
        totalMinor,
        customerId,
      ],
    );
    return id;
  };

  const pay = (
    orderId: string,
    amount: number,
    method: 'cash' | 'store_credit',
    creditExtra?: boolean,
  ) =>
    paymentsService.recordOrderPayment(
      { orderId, amount, currency: 'NGN', method, creditExtra },
      t.a.companyId,
      t.a.userId,
    );

  const cleanup = async () => {
    await pool.query(
      `DELETE FROM store_credit_entries WHERE company_id IN (SELECT id FROM companies WHERE name LIKE $1)`,
      [`${E2E_MARKER}-%`],
    );
    await cleanupTenants(pool);
  };

  beforeAll(async () => {
    pool = getPool();
    await cleanup();
    const db = drizzle(pool, { schema });
    const cache = { bumpCompanyVersion: async () => undefined };
    const audit = { logAction: async () => undefined };
    credit = new StoreCreditService(
      db as any,
      audit as any,
      cache as any,
      {
        send: emailSend,
      } as any,
    );

    const quiet = { create: async () => undefined };
    paymentsService = Reflect.construct(PaymentService, [
      db,
      {}, // aws
      {}, // invoiceService
      quiet, // notifications
      { creditForOrder: async () => undefined }, // loyalty
      {}, // paymentConfirmedEmail
      {}, // paymentReceipt
      {}, // evidenceUploadedEmail
      audit,
      {}, // companySettings
      {
        reinstateExpiredOrderInTx: async () => ({
          reinstated: false,
          shortfalls: [],
        }),
      },
      {}, // notificationPrefs
      { emit: () => undefined }, // events
      credit,
    ]) as PaymentService;

    t = await seedTwoTenants(pool);
    await pool.query(
      `INSERT INTO stores (id, company_id, name, slug, default_currency)
       VALUES ($1, $2, 'Ivory Lane', $3, 'NGN')`,
      [storeId, t.a.companyId, `ivory-${storeId.slice(0, 6)}`],
    );
    for (const [id, name] of [
      [rasak, 'Mr Rasak'],
      [walkIn, 'Walk-in'],
    ]) {
      await pool.query(
        `INSERT INTO customers (id, company_id, store_id, display_name, billing_email) VALUES ($1, $2, $3, $4, $5)`,
        [
          id,
          t.a.companyId,
          storeId,
          name,
          `${name.replace(/\W/g, '').toLowerCase()}@example.test`,
        ],
      );
    }
  });

  afterAll(async () => {
    await cleanup();
    await closePool();
  });

  it('adds money received by hand, recording the payment too', async () => {
    const res = await credit.adjust(
      t.a.companyId,
      rasak,
      {
        direction: 'add',
        amount: 200_000,
        reason: 'Dropped an item on his last order',
        moneyReceived: { method: 'bank_transfer', reference: 'TRF-118' },
      },
      actor(),
    );

    expect(res.entry.kind).toBe('money_received');
    // The customer hears about it; the typed reason stays internal.
    await new Promise((r) => setTimeout(r, 50));
    expect(emailSend).toHaveBeenCalledWith(
      expect.objectContaining({
        toEmail: 'mrrasak@example.test',
        amountMinor: 20_000_000,
        balanceMinor: 20_000_000,
        reason: 'Added by Ivory Lane',
      }),
    );
    expect(res.currency).toBe('NGN');
    expect(await balance(rasak)).toBe(20_000_000);

    const { rows } = await pool.query(
      `SELECT method, amount_minor, status, order_id FROM payments WHERE id = $1`,
      [res.entry.paymentId],
    );
    expect(rows[0]).toMatchObject({
      method: 'bank_transfer',
      status: 'succeeded',
      order_id: null,
    });
    expect(Number(rows[0].amount_minor)).toBe(20_000_000);
  });

  it('takes credit away by hand, never below zero', async () => {
    await credit.adjust(
      t.a.companyId,
      rasak,
      { direction: 'remove', amount: 5_000, reason: 'Typo fix' },
      actor(),
    );
    expect(await balance(rasak)).toBe(19_500_000);

    await expect(
      credit.adjust(
        t.a.companyId,
        walkIn,
        { direction: 'remove', amount: 1, reason: 'Nothing to take' },
        actor(),
      ),
    ).rejects.toThrow(BadRequestException);
    expect(await balance(walkIn)).toBe(0);
  });

  it('spends credit as a payment, and refuses more than the balance', async () => {
    const order = await newOrder(25_000_000, rasak); // ₦250,000

    await expect(pay(order, 250_000, 'store_credit')).rejects.toThrow(
      /only ₦195,000 store credit/,
    );
    expect(await balance(rasak)).toBe(19_500_000);

    const res = await pay(order, 195_000, 'store_credit');
    expect(res.fullyPaid).toBe(false);
    expect(await balance(rasak)).toBe(0);

    const { rows } = await pool.query(
      `SELECT kind, amount_minor, payment_id FROM store_credit_entries
        WHERE customer_id = $1 AND kind = 'spent'`,
      [rasak],
    );
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].amount_minor)).toBe(-19_500_000);
    expect(rows[0].payment_id).toBe(res.paymentId);

    // The rest in cash settles it.
    const rest = await pay(order, 55_000, 'cash');
    expect(rest.fullyPaid).toBe(true);
  });

  it('lets only one of two tills spend the same credit', async () => {
    await credit.adjust(
      t.a.companyId,
      rasak,
      { direction: 'add', amount: 10_000, reason: 'Goodwill' },
      actor(),
    );
    const a = await newOrder(1_000_000, rasak);
    const b = await newOrder(1_000_000, rasak);

    const results = await Promise.allSettled([
      pay(a, 10_000, 'store_credit'),
      pay(b, 10_000, 'store_credit'),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await balance(rasak)).toBe(0);
  });

  it('refuses paying more than is owed, unless the extra is kept as credit', async () => {
    // Mr Rasak's case: ₦2,876,000 paid for ₦2,676,000 owed.
    const order = await newOrder(267_600_000, rasak);

    await expect(pay(order, 2_876_000, 'cash')).rejects.toThrow(
      /exceeds remaining balance/,
    );

    const res = await pay(order, 2_876_000, 'cash', true);
    expect(res.fullyPaid).toBe(true);
    expect(res.creditedMinor).toBe(20_000_000);
    expect(await balance(rasak)).toBe(20_000_000);
    await new Promise((r) => setTimeout(r, 50));
    expect(emailSend).toHaveBeenLastCalledWith(
      expect.objectContaining({
        reason: expect.stringMatching(/^Paid more than was owed on order SC-/),
        amountMinor: 20_000_000,
      }),
    );

    // The payment is the money that came in, all of it.
    const { rows } = await pool.query(
      `SELECT amount_minor FROM payments WHERE id = $1`,
      [res.paymentId],
    );
    expect(Number(rows[0].amount_minor)).toBe(287_600_000);
  });

  it('keeps nothing as credit for an order with no customer', async () => {
    const order = await newOrder(1_000_000, null);
    await expect(pay(order, 20_000, 'cash', true)).rejects.toThrow(
      /Add a customer/,
    );
    await expect(pay(order, 10_000, 'store_credit')).rejects.toThrow(
      /Add a customer/,
    );
  });

  it('lists the history newest first, with who did it', async () => {
    const h = await credit.history(t.a.companyId, rasak);
    expect(h.balanceMinor).toBe(20_000_000);
    expect(h.currency).toBe('NGN');
    expect(h.entries[0].kind).toBe('overpaid');
    expect(h.entries.map((e) => e.kind)).toEqual(
      expect.arrayContaining(['money_received', 'manual', 'spent', 'overpaid']),
    );
    expect(h.entries.find((e) => e.kind === 'spent')?.orderNumber).toMatch(
      /^SC-/,
    );
  });

  it('counts only what is still paid toward an order once some moved to credit', async () => {
    // Paid ₦100,000 in full, then a ₦30,000 item dropped as credit, then
    // the order grew by ₦20,000: it owes ₦20,000, not nothing.
    const order = await newOrder(10_000_000, walkIn);
    await pay(order, 100_000, 'cash');
    const db = drizzle(pool, { schema });
    await db.transaction((tx) =>
      credit.issueInTx(tx as any, {
        companyId: t.a.companyId,
        customerId: walkIn,
        amountMinor: 3_000_000,
        kind: 'dropped_item',
        currency: 'NGN',
        orderId: order,
        createdByUserId: t.a.userId,
      }),
    );
    await pool.query(
      `UPDATE orders SET status = 'pending_payment', total = 90000, total_minor = 9000000 WHERE id = $1`,
      [order],
    );

    await expect(pay(order, 30_000, 'store_credit')).rejects.toThrow(
      /exceeds remaining balance of 20000\.00/,
    );
    const res = await pay(order, 20_000, 'store_credit');
    expect(res.fullyPaid).toBe(true);
    expect(await balance(walkIn)).toBe(1_000_000);
  });
});
