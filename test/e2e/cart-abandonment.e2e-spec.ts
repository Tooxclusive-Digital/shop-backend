/**
 * An abandoned cart is the shopper's to come back to, against a real
 * database: the sweep flags quiet storefront carts once (never a till's),
 * a refresh with the cart's own token resumes it and pushes its 30-day
 * window out, and the reminder link won't reopen a cart that was ordered.
 */
import { randomUUID } from 'crypto';
import { createHash } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { AbandonedCartService } from 'src/domains/commerce/cart/services/abandoned-cart.service';
import {
  CART_LIFETIME_DAYS,
  CartTokenService,
} from 'src/domains/commerce/cart/services/cart-token.service';
import { StoresService } from 'src/domains/commerce/stores/stores.service';
import { closePool, getPool } from './harness';
import { cleanupTenants, seedTwoTenants, TwoTenants } from './fixtures';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const hash = (t: string) => createHash('sha256').update(t).digest('hex');

describe('cart abandonment', () => {
  let pool: Pool;
  let t: TwoTenants;
  let sweep: AbandonedCartService;
  let tokens: CartTokenService;
  const notifications = { sendRecoveryEmail: jest.fn() };
  const credits = { debit: jest.fn(), refund: jest.fn() };
  const noDomainStoreId = randomUUID();
  const customerId = randomUUID();
  const storeId = randomUUID();
  const ids = {
    quiet: randomUUID(),
    pos: randomUUID(),
    busy: randomUUID(),
    ordered: randomUUID(),
    reminded: randomUUID(),
    noDomain: randomUUID(),
  };

  const insertCart = (
    id: string,
    channel: 'online' | 'pos',
    quietForMs: number,
    extra: Record<string, unknown> = {},
  ) =>
    pool.query(
      `INSERT INTO carts (id, company_id, store_id, owner_type, status, channel,
         guest_token, guest_refresh_token_hash, guest_refresh_token_expires_at,
         last_activity_at, expires_at, currency, subtotal, total,
         recovery_token, converted_order_id)
       VALUES ($1, $2, $3, 'guest', $4, $5, $6, $7, $8, $9, $10, 'NGN', '0', '0', $11, NULL)`,
      [
        id,
        t.a.companyId,
        storeId,
        extra.status ?? 'active',
        channel,
        `token-${id}`,
        hash(`refresh-${id}`),
        new Date(Date.now() + 10 * DAY),
        new Date(Date.now() - quietForMs),
        new Date(Date.now() - quietForMs + DAY),
        extra.recoveryToken ?? null,
      ],
    );

  const row = async (id: string) =>
    (
      await pool.query(
        `SELECT status, abandoned_at, guest_refresh_token_expires_at
           FROM carts WHERE id = $1`,
        [id],
      )
    ).rows[0];

  beforeAll(async () => {
    pool = getPool();
    await cleanupTenants(pool);
    t = await seedTwoTenants(pool);
    const db = drizzle(pool, { schema }) as any;

    sweep = new AbandonedCartService(
      db,
      notifications as any,
      { get: () => undefined } as any,
      { bumpCompanyVersion: jest.fn() } as any,
      credits as any,
      // No plugin, so the sweep flags carts and sends nothing.
      { isPluginEnabled: jest.fn().mockResolvedValue(false) } as any,
      {} as any,
      {} as any,
      new StoresService(
        db,
        // Pass-through cache: read the domains straight from the database.
        {
          getOrSetVersioned: (_c: string, _k: unknown, fn: () => unknown) =>
            fn(),
        } as any,
        {} as any,
        {} as any,
        {} as any,
      ),
    );
    tokens = new CartTokenService(db, {
      generateTempToken: jest.fn(async () => `fresh-${randomUUID()}`),
    } as any);

    await pool.query(
      `INSERT INTO stores (id, company_id, name, slug, default_currency)
       VALUES ($1, $2, 'Ivory Lane', $3, 'NGN')`,
      [storeId, t.a.companyId, `${t.a.companyName}-store`],
    );
    await insertCart(ids.quiet, 'online', 2 * HOUR);
    await insertCart(ids.pos, 'pos', 2 * HOUR);
    await insertCart(ids.busy, 'online', 10 * 60 * 1000);
    await insertCart(ids.ordered, 'online', 2 * HOUR, {
      status: 'converted',
      recoveryToken: 'recovery-ordered',
    });

    // The store's own address: a primary custom domain beside its
    // salescenta.com subdomain. A second store has no domain at all.
    await pool.query(
      `INSERT INTO store_domains (id, store_id, domain, is_primary) VALUES
         ($1, $3, 'shop.ivorylane.test', true),
         ($2, $3, 'ivorylane.salescenta.com', false)`,
      [randomUUID(), randomUUID(), storeId],
    );
    await pool.query(
      `INSERT INTO stores (id, company_id, name, slug, default_currency)
       VALUES ($1, $2, 'No Domain', $3, 'NGN')`,
      [noDomainStoreId, t.a.companyId, `${t.a.companyName}-nodomain`],
    );
    await pool.query(
      `INSERT INTO customers (id, company_id, display_name, first_name, billing_email)
       VALUES ($1, $2, 'Ruth Adeyemi', 'Ruth', 'ruth@example.test')`,
      [customerId, t.a.companyId],
    );
    for (const [id, store] of [
      [ids.reminded, storeId],
      [ids.noDomain, noDomainStoreId],
    ]) {
      await insertCart(id, 'online', 2 * HOUR, { status: 'abandoned' });
      await pool.query(
        `UPDATE carts SET customer_id = $2, store_id = $3, abandoned_at = now() WHERE id = $1`,
        [id, customerId, store],
      );
    }
  });

  afterAll(async () => {
    await cleanupTenants(pool);
    await closePool();
  });

  it('flags quiet storefront carts, and leaves till carts and busy carts alone', async () => {
    await sweep.markAndNotifyAbandoned();

    expect((await row(ids.quiet)).status).toBe('abandoned');
    expect((await row(ids.pos)).status).toBe('active');
    expect((await row(ids.busy)).status).toBe('active');
  });

  it('resumes the cart when its shopper refreshes with its own token', async () => {
    const before = await row(ids.quiet);
    const refreshed = await tokens.refreshCartAccessToken({
      companyId: t.a.companyId,
      cartId: ids.quiet,
      refreshToken: `refresh-${ids.quiet}`,
    });

    const after = await row(ids.quiet);
    expect(refreshed.cart.status).toBe('active');
    expect(after.status).toBe('active');
    // Still marked as once abandoned, so the reminder isn't sent twice.
    expect(after.abandoned_at).toEqual(before.abandoned_at);

    const lifetime =
      new Date(after.guest_refresh_token_expires_at).getTime() - Date.now();
    expect(lifetime).toBeGreaterThan((CART_LIFETIME_DAYS - 1) * DAY);
    expect(lifetime).toBeLessThanOrEqual(CART_LIFETIME_DAYS * DAY);
  });

  it('does not flag a resumed cart a second time', async () => {
    await pool.query(
      `UPDATE carts SET last_activity_at = now() - interval '3 hours' WHERE id = $1`,
      [ids.quiet],
    );
    await sweep.markAndNotifyAbandoned();
    expect((await row(ids.quiet)).status).toBe('active');
  });

  it('resumes an abandoned cart whose token the caller has checked', async () => {
    await pool.query(`UPDATE carts SET status = 'abandoned' WHERE id = $1`, [
      ids.busy,
    ]);
    const cart = (
      await pool.query(`SELECT * FROM carts WHERE id = $1`, [ids.busy])
    ).rows[0];

    const resumed = await tokens.resumeIfAbandoned(t.a.companyId, {
      ...cart,
      status: 'abandoned',
    });
    expect(resumed.status).toBe('active');
    expect((await row(ids.busy)).status).toBe('active');
  });

  it('refuses a refresh with the wrong refresh token', async () => {
    await pool.query(`UPDATE carts SET status = 'abandoned' WHERE id = $1`, [
      ids.busy,
    ]);
    await expect(
      tokens.refreshCartAccessToken({
        companyId: t.a.companyId,
        cartId: ids.busy,
        refreshToken: 'not-the-right-one',
      }),
    ).rejects.toThrow(/Invalid refresh token/);
    expect((await row(ids.busy)).status).toBe('abandoned');
  });

  it('keeps an ordered cart closed, even from its reminder link', async () => {
    await expect(
      tokens.refreshCartAccessToken({
        companyId: t.a.companyId,
        cartId: ids.ordered,
        refreshToken: `refresh-${ids.ordered}`,
      }),
    ).rejects.toThrow(/not active/);
    await expect(
      sweep.recoverByToken('recovery-ordered', t.a.companyId),
    ).rejects.toThrow(/already been ordered/);
    expect((await row(ids.ordered)).status).toBe('converted');
  });

  it("sends the reminder to the cart's own store, at its primary domain", async () => {
    notifications.sendRecoveryEmail.mockClear();
    await sweep.sendRecovery(t.a.companyId, ids.reminded);

    const [mail] = notifications.sendRecoveryEmail.mock.calls[0];
    expect(mail.to).toBe('ruth@example.test');
    expect(mail.recoveryUrl).toMatch(
      /^https:\/\/shop\.ivorylane\.test\/cart\/recover\?token=[0-9a-f]{64}$/,
    );
    expect(credits.debit).toHaveBeenCalledTimes(1);
  });

  it('sends nothing, and spends no credit, for a store with no domain', async () => {
    notifications.sendRecoveryEmail.mockClear();
    credits.debit.mockClear();
    await sweep.sendRecovery(t.a.companyId, ids.noDomain);
    expect(notifications.sendRecoveryEmail).not.toHaveBeenCalled();
    expect(credits.debit).not.toHaveBeenCalled();
  });

  it('restores the cart from its link with a refresh token that works', async () => {
    const { rows } = await pool.query(
      `SELECT recovery_token FROM carts WHERE id = $1`,
      [ids.reminded],
    );
    const token = rows[0].recovery_token as string;

    // Another store's domain can't use it.
    await expect(sweep.recoverByToken(token, t.b.companyId)).rejects.toThrow(
      /Invalid or expired/,
    );

    const recovered = await sweep.recoverByToken(token, t.a.companyId);
    expect(recovered.cartId).toBe(ids.reminded);
    expect(recovered.guestRefreshToken).toEqual(expect.any(String));
    expect((await row(ids.reminded)).status).toBe('active');
    expect((await row(ids.reminded)).abandoned_at).not.toBeNull();

    // The refresh token it handed back is the cart's real one now.
    const refreshed = await tokens.refreshCartAccessToken({
      companyId: t.a.companyId,
      cartId: ids.reminded,
      refreshToken: recovered.guestRefreshToken,
    });
    expect(refreshed.cart.status).toBe('active');

    // And the link only works once.
    await expect(sweep.recoverByToken(token, t.a.companyId)).rejects.toThrow(
      /Invalid or expired/,
    );
  });
});
