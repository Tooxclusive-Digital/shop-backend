/**
 * Who a company-wide notification reaches, against a real database: the
 * push, the bell and its unread count, and mark-all-read.
 *
 * The rule (notification-audience.ts) is SQL over user_store_access and
 * the role's permissions, so this runs for real. Cache, Pusher and Expo
 * are stubbed; Expo's send is a spy, so the test can say which devices a
 * push was sent to.
 */
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { PushSenderService } from 'src/domains/notification/push/push-sender.service';
import { NotificationsService } from 'src/domains/notification/in-app/notifications.service';
import type { NotificationType } from 'src/domains/notification/input/create-notification.type';
import { closePool, getPool } from './harness';
import { cleanupTenants, E2E_MARKER } from './fixtures';

const OWNER_PERMS = [
  'orders.read',
  'quotes.read',
  'payments.read',
  'inventory.read',
  'inventory.dispatches.read',
  'bookings.appointments.read',
];
// As LSA's roles: sales sees orders, quotes and payments but not
// dispatches; inventory managers see orders and dispatches.
const SALES_PERMS = ['orders.read', 'quotes.read', 'payments.read'];
const INVENTORY_PERMS = [
  'orders.read',
  'inventory.read',
  'inventory.dispatches.read',
];

describe('who a company-wide notification reaches', () => {
  let pool: Pool;
  let push: PushSenderService;
  let notifications: NotificationsService;
  let sentTo: string[] = [];
  const realtime = { emit: jest.fn(async () => undefined) };

  const companyId = randomUUID();
  const lagos = randomUUID();
  const abuja = randomUUID();
  const ids = {
    owner: randomUUID(),
    salesLagos: randomUUID(),
    inventory: randomUUID(),
    noStores: randomUUID(),
  };
  const token = (who: keyof typeof ids) => `ExponentPushToken[${ids[who]}]`;
  const who = (tokens: string[]) =>
    (Object.keys(ids) as (keyof typeof ids)[])
      .filter((k) => tokens.includes(token(k)))
      .sort();

  beforeAll(async () => {
    pool = getPool();
    await cleanupTenants(pool);
    const db = drizzle(pool, { schema }) as any;

    const name = `${E2E_MARKER}-audience-${randomUUID().slice(0, 8)}`;
    await pool.query(
      `INSERT INTO companies (id, name, slug, is_active, industry)
       VALUES ($1, $2, $2, true, 'home')`,
      [companyId, name],
    );

    const roles = {
      owner: randomUUID(),
      sales: randomUUID(),
      inventory: randomUUID(),
    };
    await pool.query(
      `INSERT INTO company_roles (id, company_id, name, is_system)
       VALUES ($1, $4, 'owner', true), ($2, $4, 'sales', true),
              ($3, $4, 'inventory_manager', true)`,
      [roles.owner, roles.sales, roles.inventory, companyId],
    );
    for (const key of OWNER_PERMS) {
      await pool.query(
        `INSERT INTO permissions (id, key) VALUES ($1, $2)
         ON CONFLICT (key) DO NOTHING`,
        [randomUUID(), key],
      );
    }
    for (const [role, perms] of [
      [roles.owner, OWNER_PERMS],
      [roles.sales, SALES_PERMS],
      [roles.inventory, INVENTORY_PERMS],
    ] as const) {
      await pool.query(
        `INSERT INTO company_role_permissions (id, company_role_id, permission_id)
         SELECT gen_random_uuid(), $1, p.id FROM permissions p
         WHERE p.key = ANY($2)`,
        [role, perms],
      );
    }

    const people: [keyof typeof ids, string, string][] = [
      ['owner', 'Amaka', roles.owner],
      ['salesLagos', 'Funmi', roles.sales],
      ['inventory', 'Kunle', roles.inventory],
      ['noStores', 'Tobi', roles.sales],
    ];
    for (const [key, first, role] of people) {
      await pool.query(
        `INSERT INTO users (id, email, password, first_name, company_id, company_role_id, is_verified, is_active)
         VALUES ($1, $2, 'x', $3, $4, $5, true, true)`,
        [
          ids[key],
          `${name}-${first}@example.test`.toLowerCase(),
          first,
          companyId,
          role,
        ],
      );
      await pool.query(
        `INSERT INTO device_tokens (id, user_id, company_id, token, platform)
         VALUES (gen_random_uuid(), $1, $2, $3, 'ios')`,
        [ids[key], companyId, token(key)],
      );
    }

    await pool.query(
      `INSERT INTO stores (id, company_id, name, slug, default_currency)
       VALUES ($1, $3, 'Ivory Lane', $4, 'NGN'), ($2, $3, 'Ivory Lane Abuja', $5, 'NGN')`,
      [lagos, abuja, companyId, `${name}-a`, `${name}-b`],
    );
    // Funmi works only in Lagos: Abuja was taken away, which keeps the
    // row switched off. Tobi has no store yet.
    await pool.query(
      `INSERT INTO user_store_access (id, user_id, store_id, is_active)
       VALUES (gen_random_uuid(), $1, $4, true), (gen_random_uuid(), $1, $5, true),
              (gen_random_uuid(), $2, $4, true), (gen_random_uuid(), $2, $5, false),
              (gen_random_uuid(), $3, $4, true), (gen_random_uuid(), $3, $5, true)`,
      [ids.owner, ids.salesLagos, ids.inventory, lagos, abuja],
    );

    const logger = { warn: jest.fn(), info: jest.fn() } as any;
    push = new PushSenderService(db, logger);
    jest
      .spyOn((push as any).expo, 'sendPushNotificationsAsync')
      .mockImplementation(async (chunk: any) => {
        sentTo.push(...chunk.map((m: { to: string }) => m.to));
        return [];
      });

    const cache = {
      getOrSetVersioned: async (_c: string, _k: unknown, fn: () => unknown) =>
        fn(),
      bumpCompanyVersion: async () => 1,
    } as any;
    // A push spy here: create()'s push is fire-and-forget, so the push
    // cases call PushSenderService directly and await it.
    notifications = new NotificationsService(
      db,
      cache,
      { send: jest.fn(async () => undefined) } as any,
      realtime as any,
    );
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM companies WHERE id = $1`, [companyId]);
    await cleanupTenants(pool);
    await closePool();
  });

  const pushed = async (params: {
    type: string;
    storeId?: string | null;
    userId?: string | null;
  }) => {
    sentTo = [];
    await push.send({ companyId, title: 'Test', ...params });
    return who(sentTo);
  };

  describe('push', () => {
    it("goes only to people with access to the notification's store", async () => {
      expect(
        await pushed({ type: 'payment_received', storeId: abuja }),
      ).toEqual(['owner']);
    });

    it('goes only to roles that can see that kind of thing', async () => {
      // Funmi has Lagos but sales can't see dispatches.
      expect(
        await pushed({ type: 'dispatch_requested', storeId: lagos }),
      ).toEqual(['inventory', 'owner']);
      // Kunle has Lagos but inventory managers can't see quotes.
      expect(await pushed({ type: 'new_quote', storeId: lagos })).toEqual([
        'owner',
        'salesLagos',
      ]);
    });

    it('without a store, goes to every role that can see it', async () => {
      expect(await pushed({ type: 'payment_received', storeId: null })).toEqual(
        ['noStores', 'owner', 'salesLagos'],
      );
    });

    it('addressed to one person, goes to that person only', async () => {
      expect(
        await pushed({ type: 'added_to_deal', userId: ids.salesLagos }),
      ).toEqual(['salesLagos']);
    });

    it('still leaves out people who turned push off for the category', async () => {
      await pool.query(
        `INSERT INTO user_notification_preferences (id, user_id, company_id, category, email, push)
         VALUES (gen_random_uuid(), $1, $2, 'orders', true, false)`,
        [ids.owner, companyId],
      );
      try {
        sentTo = [];
        await push.send({
          companyId,
          title: 'Test',
          type: 'new_quote',
          storeId: lagos,
          category: 'orders',
        });
        expect(who(sentTo)).toEqual(['salesLagos']);
      } finally {
        await pool.query(
          `DELETE FROM user_notification_preferences WHERE user_id = $1`,
          [ids.owner],
        );
      }
    });
  });

  describe('the bell', () => {
    const created: Record<string, string> = {};

    beforeAll(async () => {
      const make = async (
        key: string,
        type: NotificationType,
        storeId: string | null,
        userId: string | null = null,
      ) => {
        const row = await notifications.create({
          companyId,
          storeId,
          userId,
          type,
          title: key,
        });
        created[key] = row.id;
      };
      await make('quoteLagos', 'new_quote', lagos);
      await make('paymentAbuja', 'payment_received', abuja);
      await make('dispatchLagos', 'dispatch_requested', lagos);
      await make('forKunle', 'added_to_deal', lagos, ids.inventory);
      await make('payout', 'payment_received', null);
    });

    const listed = async (userId: string) =>
      (await notifications.list({ companyId, userId }))
        .map((n) => n.title)
        .sort();

    it("lists what's addressed to you and what your stores and role can see", async () => {
      expect(await listed(ids.owner)).toEqual([
        'dispatchLagos',
        'paymentAbuja',
        'payout',
        'quoteLagos',
      ]);
      expect(await listed(ids.salesLagos)).toEqual(['payout', 'quoteLagos']);
      expect(await listed(ids.inventory)).toEqual([
        'dispatchLagos',
        'forKunle',
      ]);
      expect(await listed(ids.noStores)).toEqual(['payout']);
    });

    it('counts only those as unread', async () => {
      await expect(
        notifications.unreadCount({ companyId, userId: ids.salesLagos }),
      ).resolves.toEqual({ count: 2 });
    });

    // In Greysteed, the bell showed what was going on in Serene (Tyler,
    // 2026-11-23): in one store it holds that store's and the storeless.
    it('in one store, shows that store and what belongs to no store', async () => {
      const inStore = async (storeId: string) =>
        (await notifications.list({ companyId, userId: ids.owner, storeId }))
          .map((n) => n.title)
          .sort();
      expect(await inStore(abuja)).toEqual(['paymentAbuja', 'payout']);
      expect(await inStore(lagos)).toEqual([
        'dispatchLagos',
        'payout',
        'quoteLagos',
      ]);
      await expect(
        notifications.unreadCount({
          companyId,
          userId: ids.owner,
          storeId: abuja,
        }),
      ).resolves.toEqual({ count: 2 });
    });

    it("mark all as read leaves other stores' notifications unread", async () => {
      await notifications.markAllAsRead({ companyId, userId: ids.salesLagos });
      await expect(
        notifications.unreadCount({ companyId, userId: ids.salesLagos }),
      ).resolves.toEqual({ count: 0 });
      // The Abuja payment and the dispatch are still unread for Amaka.
      await expect(
        notifications.unreadCount({ companyId, userId: ids.owner }),
      ).resolves.toEqual({ count: 2 });
    });

    it('mark all as read in one store leaves the other store unread', async () => {
      // After Amaka's: the owner still has the Abuja payment and the Lagos
      // dispatch unread.
      await notifications.markAllAsRead({
        companyId,
        userId: ids.owner,
        storeId: abuja,
      });
      await expect(
        notifications.unreadCount({
          companyId,
          userId: ids.owner,
          storeId: lagos,
        }),
      ).resolves.toEqual({ count: 1 });
      await expect(
        notifications.unreadCount({ companyId, userId: ids.owner }),
      ).resolves.toEqual({ count: 1 });
    });

    it('tells the live toast who it is for', () => {
      const events = realtime.emit.mock.calls.map(
        (c: any[]) => c[0].event as { title: string },
      ) as any[];
      const byTitle = Object.fromEntries(events.map((e) => [e.title, e]));
      expect(byTitle.forKunle).toMatchObject({
        userId: ids.inventory,
        permission: null,
      });
      expect(byTitle.dispatchLagos).toMatchObject({
        userId: null,
        permission: 'inventory.dispatches.read',
      });
    });
  });

  it('checks store access for the live channel', async () => {
    await expect(
      notifications.hasStoreAccess(ids.salesLagos, lagos),
    ).resolves.toBe(true);
    await expect(
      notifications.hasStoreAccess(ids.salesLagos, abuja),
    ).resolves.toBe(false);
    await expect(
      notifications.hasStoreAccess(ids.salesLagos, 'not-a-store'),
    ).resolves.toBe(false);
  });
});
