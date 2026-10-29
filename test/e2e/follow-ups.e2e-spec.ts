/**
 * Follow-ups lists and the 8:00 summary, against a real database.
 *
 * The lists rank and count with SQL a mock can't check (the tab windows,
 * whose a follow-up is, the "last one" test), and the summary decides who
 * hears about what from roles, store access and stage settings. Push, the
 * email transport, the cache and live delivery are stubbed; notifications
 * and preferences are real rows.
 */
import { ForbiddenException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { AdminCustomersService } from 'src/domains/customers/admin-customers.service';
import { DealAccessService } from 'src/domains/pipeline/deal-access.service';
import { PipelineService } from 'src/domains/pipeline/pipeline.service';
import { DealsService } from 'src/domains/pipeline/deals.service';
import { DealMovesService } from 'src/domains/pipeline/deal-moves.service';
import { DealProductsService } from 'src/domains/pipeline/deal-products.service';
import { FollowUpsService } from 'src/domains/pipeline/follow-ups.service';
import { FollowUpRemindersService } from 'src/domains/pipeline/follow-up-reminders.service';
import { NotificationsService } from 'src/domains/notification/in-app/notifications.service';
import { NotificationPreferencesService } from 'src/domains/notification/preferences/notification-preferences.service';
import {
  addDays,
  lagosDayStart,
  lagosToday,
} from 'src/domains/pipeline/follow-up-rules';
import { closePool, getPool } from './harness';
import { cleanupTenants, E2E_MARKER } from './fixtures';

const MANAGER_PERMS = [
  'deals.read',
  'deals.read_all',
  'deals.create',
  'deals.update',
  'deals.settings',
];
const SALES_PERMS = ['deals.read', 'deals.create', 'deals.update'];

describe('follow-ups lists and reminders', () => {
  let pool: Pool;
  let pipeline: PipelineService;
  let deals: DealsService;
  let moves: DealMovesService;
  let followUps: FollowUpsService;
  let reminders: FollowUpRemindersService;
  let preferences: NotificationPreferencesService;
  const push = { send: jest.fn(async () => undefined) };
  const digest = {
    dealUrl: (id: string) => `https://app.test/sales/pipeline/${id}`,
    send: jest.fn(async () => undefined),
  };
  let pluginOn = true;

  const companyId = randomUUID();
  const storeId = randomUUID();
  const otherStoreId = randomUUID();
  const ids = {
    owner: randomUUID(),
    repA: randomUUID(),
    repB: randomUUID(),
  };
  const owner = { id: ids.owner, companyId, permissions: MANAGER_PERMS };
  const repA = { id: ids.repA, companyId, permissions: SALES_PERMS };
  const repB = { id: ids.repB, companyId, permissions: SALES_PERMS };

  const today = lagosToday();
  let stageIds: Record<string, string>;
  let otherStageId: string;

  beforeAll(async () => {
    pool = getPool();
    await cleanupTenants(pool);
    const db = drizzle(pool, { schema }) as any;

    const name = `${E2E_MARKER}-follow-ups-${randomUUID().slice(0, 8)}`;
    await pool.query(
      `INSERT INTO companies (id, name, slug, is_active, industry)
       VALUES ($1, $2, $2, true, 'home')`,
      [companyId, name],
    );

    // The summary reads roles from the database, so these are real.
    const managerRole = randomUUID();
    const salesRole = randomUUID();
    await pool.query(
      `INSERT INTO company_roles (id, company_id, name, is_system)
       VALUES ($1, $3, 'owner', true), ($2, $3, 'sales', true)`,
      [managerRole, salesRole, companyId],
    );
    for (const key of ['deals.read', 'deals.read_all']) {
      await pool.query(
        `INSERT INTO permissions (id, key) VALUES ($1, $2)
         ON CONFLICT (key) DO NOTHING`,
        [randomUUID(), key],
      );
    }
    await pool.query(
      `INSERT INTO company_role_permissions (id, company_role_id, permission_id)
       SELECT gen_random_uuid(), r, p.id
       FROM unnest($1::uuid[]) AS r, permissions p WHERE p.key = 'deals.read'`,
      [[managerRole, salesRole]],
    );
    await pool.query(
      `INSERT INTO company_role_permissions (id, company_role_id, permission_id)
       SELECT gen_random_uuid(), $1, p.id FROM permissions p
       WHERE p.key = 'deals.read_all'`,
      [managerRole],
    );

    const userRows: [string, string, string][] = [
      [ids.owner, 'Amaka', managerRole],
      [ids.repA, 'Funmi', salesRole],
      [ids.repB, 'Kunle', salesRole],
    ];
    for (const [id, first, role] of userRows) {
      await pool.query(
        `INSERT INTO users (id, email, password, first_name, company_id, company_role_id, is_verified, is_active)
         VALUES ($1, $2, 'x', $3, $4, $5, true, true)`,
        [
          id,
          `${name}-${first}@example.test`.toLowerCase(),
          first,
          companyId,
          role,
        ],
      );
    }
    await pool.query(
      `INSERT INTO stores (id, company_id, name, slug, default_currency)
       VALUES ($1, $3, 'Ivory Lane', $4, 'NGN'), ($2, $3, 'Ivory Lane Abuja', $5, 'NGN')`,
      [storeId, otherStoreId, companyId, `${name}-a`, `${name}-b`],
    );
    // Funmi works in both stores, Kunle only in Lagos.
    await pool.query(
      `INSERT INTO user_store_access (id, user_id, store_id)
       VALUES (gen_random_uuid(), $1, $4), (gen_random_uuid(), $1, $5),
              (gen_random_uuid(), $2, $4), (gen_random_uuid(), $2, $5),
              (gen_random_uuid(), $3, $4)`,
      [ids.owner, ids.repA, ids.repB, storeId, otherStoreId],
    );

    const audit = { logAction: jest.fn(async () => undefined) } as any;
    const cache = { bumpCompanyVersion: jest.fn(async () => 1) } as any;
    const customersService = {
      findOrCreateForGuestCheckout:
        AdminCustomersService.prototype.findOrCreateForGuestCheckout,
    } as any;

    // Who's told about what is checked in deal-people.e2e-spec.ts.
    const notifier = {
      addedToDeal: jest.fn(async () => undefined),
      handedOver: jest.fn(async () => undefined),
      followUpAssigned: jest.fn(async () => undefined),
    } as any;
    const access = new DealAccessService(db);
    pipeline = new PipelineService(db, access, audit);
    const products = new DealProductsService(db, access, audit);
    deals = new DealsService(
      db,
      access,
      pipeline,
      customersService,
      products,
      cache,
      audit,
      notifier,
    );
    moves = new DealMovesService(db, access, audit);
    followUps = new FollowUpsService(db, access);
    preferences = new NotificationPreferencesService(db);
    const notifications = new NotificationsService(
      db,
      cache,
      push as any,
      { emit: jest.fn(async () => undefined) } as any,
    );
    // Only this company has the plugin, so other tenants' deals in the
    // test database never reach the summary.
    const companySettings = {
      isPluginEnabled: jest.fn(
        async (id: string) => pluginOn && id === companyId,
      ),
    } as any;
    reminders = new FollowUpRemindersService(
      db,
      companySettings,
      notifications,
      preferences,
      digest as any,
    );

    const p = await pipeline.setupFromTemplate(
      owner,
      storeId,
      'home_furnishings',
    );
    stageIds = Object.fromEntries(p.stages.map((s) => [s.name, s.id]));
    const other = await pipeline.setupFromTemplate(
      owner,
      otherStoreId,
      'general',
    );
    otherStageId = other.stages[0].id;
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM companies WHERE id = $1`, [companyId]);
    await cleanupTenants(pool);
    await closePool();
  });

  /** Moves a deal's open follow-ups to a day, past days included. */
  const dueOn = async (dealId: string, day: string) => {
    await pool.query(
      `UPDATE deal_activities SET due_at = $2
       WHERE deal_id = $1 AND type = 'follow_up'
         AND done_at IS NULL AND cancelled_at IS NULL`,
      [dealId, lagosDayStart(day)],
    );
    await pool.query(`UPDATE deals SET next_follow_up_at = $2 WHERE id = $1`, [
      dealId,
      lagosDayStart(day),
    ]);
  };

  let phone = 100;
  const newDeal = (
    actor: typeof repA,
    customer: string,
    extra: Record<string, unknown> = {},
  ) =>
    deals.create(actor, {
      storeId,
      title: 'Dining set and rug',
      valueMinor: 148_000_000,
      source: 'whatsapp',
      customer: { name: customer, phone: `0803 456 7${phone++}` },
      nextFollowUpOn: today,
      ...extra,
    });

  const openFollowUpId = async (dealId: string) => {
    const r = await pool.query(
      `SELECT id FROM deal_activities
       WHERE deal_id = $1 AND type = 'follow_up'
         AND done_at IS NULL AND cancelled_at IS NULL
       ORDER BY due_at LIMIT 1`,
      [dealId],
    );
    return r.rows[0].id as string;
  };

  let adaeze: string;
  let tunde: string;
  let palmgrove: string;
  let kemi: string;
  let ngozi: string;

  describe('the lists', () => {
    beforeAll(async () => {
      adaeze = (
        await newDeal(repA, 'Adaeze Okafor', {
          stageId: stageIds['Quote sent'],
        })
      ).deal.id;
      await dueOn(adaeze, addDays(today, -2));
      tunde = (
        await newDeal(repA, 'Tunde Bakare', { stageId: stageIds.Consultation })
      ).deal.id;
      await dueOn(tunde, addDays(today, -1));
      palmgrove = (
        await deals.create(repA, {
          storeId: otherStoreId,
          stageId: otherStageId,
          title: 'Bedding for 24 rooms',
          source: 'referral',
          customer: { name: 'Palmgrove Suites', phone: '0803 456 7999' },
          nextFollowUpOn: today,
        })
      ).deal.id;
      kemi = (
        await newDeal(repA, 'Kemi Lawal', { nextFollowUpOn: addDays(today, 3) })
      ).deal.id;
      ngozi = (await newDeal(repB, 'Ngozi Eze')).deal.id;
    });

    it('lists what is due, overdue first, across stores', async () => {
      const r = await followUps.list(repA, {});
      expect(r.whose).toBe('mine');
      expect(r.followUps.map((f) => f.customerName)).toEqual([
        'Adaeze Okafor',
        'Tunde Bakare',
        'Palmgrove Suites',
      ]);
      expect(r.counts).toEqual({
        overdue: 2,
        today: 1,
        upcoming: 1,
        doneThisWeek: 0,
      });
      expect(r.total).toBe(3);
      const adaezeRow = r.followUps[0];
      expect(adaezeRow.storeName).toBe('Ivory Lane');
      expect(adaezeRow.stageName).toBe('Quote sent');
      expect(adaezeRow.stageOpenRank).toBe(2);
      expect(adaezeRow.isLast).toBe(true);
      expect(adaezeRow.whose).toEqual({
        id: ids.repA,
        name: 'Funmi',
        isYou: true,
      });
      expect(r.followUps[2].storeName).toBe('Ivory Lane Abuja');
    });

    it('lists upcoming ones apart', async () => {
      const r = await followUps.list(repA, { tab: 'upcoming' });
      expect(r.followUps.map((f) => f.dealId)).toEqual([kemi]);
    });

    it("shows a manager everyone's first, and a rep only their own", async () => {
      const mine = await followUps.list(owner, { whose: 'mine' });
      expect(mine.followUps).toHaveLength(0);

      const all = await followUps.list(owner, {});
      expect(all.whose).toBe('everyone');
      expect(all.followUps.map((f) => f.dealId)).toEqual([
        adaeze,
        tunde,
        palmgrove,
        ngozi,
      ]);

      const rep = await followUps.list(repB, { whose: 'everyone' });
      expect(rep.whose).toBe('mine');
      expect(rep.followUps.map((f) => f.dealId)).toEqual([ngozi]);
    });

    it('narrows to a store, and refuses one you do not work in', async () => {
      const r = await followUps.list(repA, { storeId: otherStoreId });
      expect(r.followUps.map((f) => f.dealId)).toEqual([palmgrove]);
      expect(r.counts.overdue).toBe(0);

      await expect(
        followUps.list(repB, { storeId: otherStoreId }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('searches the customer, the deal and the note', async () => {
      const r = await followUps.list(repA, { q: 'tunde' });
      expect(r.followUps.map((f) => f.dealId)).toEqual([tunde]);
      expect(r.counts.overdue).toBe(1);
    });

    it('knows a deal with two open follow-ups has another after this one', async () => {
      await pool.query(
        `INSERT INTO deal_activities (id, company_id, deal_id, type, body, due_at, assigned_to_user_id)
         VALUES (gen_random_uuid(), $1, $2, 'follow_up', 'Send the swatches', $3, $4)`,
        [companyId, tunde, lagosDayStart(addDays(today, 5)), ids.repA],
      );
      const r = await followUps.list(repA, {});
      expect(r.followUps.find((f) => f.dealId === tunde)?.isLast).toBe(false);
      expect(r.counts.upcoming).toBe(2);
    });

    it('moves a ticked one to done this week', async () => {
      await moves.completeFollowUp(repA, adaeze, await openFollowUpId(adaeze), {
        next: { dueOn: addDays(today, 2), body: 'Call about the rug' },
      });
      const due = await followUps.list(repA, {});
      expect(due.followUps.map((f) => f.dealId)).not.toContain(adaeze);

      const done = await followUps.list(repA, { tab: 'done' });
      expect(done.followUps.map((f) => f.dealId)).toEqual([adaeze]);
      expect(done.followUps[0].doneAt).toBeTruthy();
      expect(done.followUps[0].isLast).toBe(false);
      expect(done.counts.doneThisWeek).toBe(1);
    });

    it("counts what's due for the badge: a rep's own, everyone's for a manager", async () => {
      expect(await followUps.dueCount(repA)).toEqual({ due: 2 });
      expect(await followUps.dueCount(repB)).toEqual({ due: 1 });
      const all = await followUps.list(owner, {});
      expect(await followUps.dueCount(owner)).toEqual({
        due: all.counts.overdue + all.counts.today,
      });
      expect((await followUps.dueCount(owner)).due).toBeGreaterThan(0);
    });

    it("counts one store's for the badge when the admin is on that store", async () => {
      for (const store of [storeId, otherStoreId]) {
        const page = await followUps.list(owner, { storeId: store });
        expect(await followUps.dueCount(owner, { storeId: store })).toEqual({
          due: page.counts.overdue + page.counts.today,
        });
      }
      const lagos = await followUps.dueCount(owner, { storeId });
      const other = await followUps.dueCount(owner, { storeId: otherStoreId });
      expect(lagos.due + other.due).toBe((await followUps.dueCount(owner)).due);
      // Someone without the store can't count it, as they can't list it.
      await expect(
        followUps.dueCount(repB, { storeId: otherStoreId }),
      ).rejects.toThrow();
    });
  });

  describe('the 8:00 summary', () => {
    let banjo: string;

    beforeAll(async () => {
      // Wanted in three days and still at Consultation: worth a warning.
      banjo = (
        await newDeal(repA, 'Banjo Design Studio', {
          title: 'Show flat styling',
          stageId: stageIds.Consultation,
          neededBy: addDays(today, 3),
          nextFollowUpOn: addDays(today, 1),
        })
      ).deal.id;
      // Confirmed already, so no warning, though it's just as close.
      await newDeal(repA, 'Cedar Court Hotel', {
        stageId: stageIds.Confirmed,
        neededBy: addDays(today, 2),
        nextFollowUpOn: addDays(today, 2),
      });
      // Too far off to warn about.
      await newDeal(repA, 'Lekki Gardens', {
        neededBy: addDays(today, 20),
        nextFollowUpOn: addDays(today, 1),
      });
      push.send.mockClear();
      digest.send.mockClear();
    });

    const notificationsFor = async (userId: string) =>
      (
        await pool.query(
          `SELECT type, title, body, data, channel FROM notifications
           WHERE user_id = $1 ORDER BY type`,
          [userId],
        )
      ).rows;

    it('does nothing for a company without the plugin', async () => {
      pluginOn = false;
      const r = await reminders.sendAll(new Date());
      pluginOn = true;
      expect(r.people).toBe(0);
      expect(digest.send).not.toHaveBeenCalled();
    });

    it('tells each person what they have, once', async () => {
      // Kunle has turned the email off.
      await preferences.setForUser({ id: ids.repB, companyId }, 'follow_ups', {
        email: false,
      });

      const r = await reminders.sendAll(new Date());
      expect(r).toEqual({ people: 2, pushes: 3, emails: 1, skipped: 0 });

      const funmi = await notificationsFor(ids.repA);
      expect(funmi.map((n) => n.type)).toEqual([
        'deals_needed_soon',
        'follow_ups_due',
      ]);
      expect(funmi[1]).toMatchObject({
        title: 'Follow-ups today',
        body: '1 overdue and 1 due today. Tunde Bakare has waited longest: 1 day.',
        channel: 'both',
      });
      expect(funmi[0]).toMatchObject({
        title: 'Needed soon: Banjo Design Studio',
        data: { dealId: banjo },
      });

      expect(digest.send).toHaveBeenCalledTimes(1);
      const email = (digest.send.mock.calls[0] as any[])[0];
      expect(email).toMatchObject({
        firstName: 'Funmi',
        overdueCount: 1,
        todayCount: 1,
        storeNames: ['Ivory Lane', 'Ivory Lane Abuja'],
      });
      expect(email.overdue[0]).toMatchObject({
        customerName: 'Tunde Bakare',
        daysOverdue: 1,
        stageName: 'Consultation',
      });
      expect(email.neededSoon.map((n: any) => n.customerName)).toEqual([
        'Banjo Design Studio',
      ]);

      // Kunle gets his in the app and on his phone, not by email.
      const kunle = await notificationsFor(ids.repB);
      expect(kunle.map((n) => n.type)).toEqual(['follow_ups_due']);
      expect(kunle[0].body).toBe('Ngozi Eze is due today.');
      expect(push.send).toHaveBeenCalledTimes(3);

      const again = await reminders.sendAll(new Date());
      expect(again).toMatchObject({ pushes: 0, emails: 0, skipped: 2 });
    });

    it('leaves out someone who no longer works in the store', async () => {
      await pool.query(`DELETE FROM notifications WHERE company_id = $1`, [
        companyId,
      ]);
      await pool.query(
        `UPDATE user_store_access SET is_active = false WHERE user_id = $1`,
        [ids.repB],
      );
      const r = await reminders.sendAll(new Date());
      expect(r.people).toBe(1);
      expect(await notificationsFor(ids.repB)).toHaveLength(0);
    });

    it('sends a follow-up nobody owns to the managers', async () => {
      await pool.query(`DELETE FROM notifications WHERE company_id = $1`, [
        companyId,
      ]);
      // A website lead left with nobody: no owner, follow-up on nobody.
      const lead = (await newDeal(repA, 'Zainab Bello', { title: 'Lead' })).deal
        .id;
      await pool.query(`UPDATE deals SET owner_user_id = NULL WHERE id = $1`, [
        lead,
      ]);
      await pool.query(
        `UPDATE deal_activities SET assigned_to_user_id = NULL
         WHERE deal_id = $1 AND type = 'follow_up'`,
        [lead],
      );
      digest.send.mockClear();

      await reminders.sendAll(new Date());

      // Amaka sees every deal in the store: it's in her summary, marked.
      const amaka = await notificationsFor(ids.owner);
      const due = amaka.find((n) => n.type === 'follow_ups_due');
      expect(due.body).toBe('Zainab Bello is due today. No owner yet.');
      expect(due.data.unowned).toBe(1);
      const email = (digest.send.mock.calls as any[][])
        .map((c) => c[0])
        .find((e) => e.firstName === 'Amaka');
      expect(
        email.today.find((r: any) => r.customerName === 'Zainab Bello'),
      ).toMatchObject({ noOwner: true });

      // Funmi made it but can't see every deal: not hers to hand out.
      const funmi = await notificationsFor(ids.repA);
      const funmiDue = funmi.find((n) => n.type === 'follow_ups_due');
      expect(funmiDue?.data.unowned ?? 0).toBe(0);
    });
  });

  describe("the team's activity", () => {
    let deal: string;
    const log = async (
      type: string,
      by: string | null,
      hoursAgo: number,
      body: string,
    ) => {
      const id = randomUUID();
      await pool.query(
        `INSERT INTO deal_activities (id, company_id, deal_id, type, body, occurred_at, created_by_user_id)
         VALUES ($1, $2, $3, $4, $5, now() - ($6 || ' hours')::interval, $7)`,
        [id, companyId, deal, type, body, hoursAgo, by],
      );
      return id;
    };

    beforeAll(async () => {
      await pool.query(
        `UPDATE user_store_access SET is_active = true WHERE user_id = $1`,
        [ids.repB],
      );
      // Its follow-up a month out, so the lists and summary above are
      // untouched.
      deal = (
        await newDeal(repB, 'Activity Bisi', {
          nextFollowUpOn: addDays(today, 30),
        })
      ).deal.id;
    });

    it('shows what the team logged, newest first', async () => {
      const call = await log('call', ids.repA, 1, 'Called about delivery');
      const note = await log('note', ids.repB, 2, 'Wants it in grey');
      // Not logged by a person, or not a contact: not in the feed.
      const website = await log('note', null, 0, 'From the website');

      const { activities } = await followUps.activity(owner, { storeId });
      const shown = activities.map((a) => a.id);
      expect(shown.indexOf(call)).toBeLessThan(shown.indexOf(note));
      expect(shown).not.toContain(website);
      expect(activities.find((a) => a.id === call)).toMatchObject({
        type: 'call',
        body: 'Called about delivery',
        deal: { id: deal },
        customerName: 'Activity Bisi',
        person: { id: ids.repA, name: 'Funmi' },
      });
    });

    it('filters by person, type and period', async () => {
      const recent = await log('whatsapp', ids.repA, 1, 'Sent the photos');
      const old = await log('whatsapp', ids.repA, 24 * 40, 'Long ago');
      const theirs = await log('visit', ids.repB, 1, 'Came in');
      const ids_ = (r: { activities: { id: string }[] }) =>
        r.activities.map((a) => a.id);

      const funmi = ids_(
        await followUps.activity(owner, { storeId, personId: ids.repA }),
      );
      expect(funmi).toContain(recent);
      expect(funmi).not.toContain(theirs);

      const whatsapps = ids_(
        await followUps.activity(owner, { storeId, type: 'whatsapp' }),
      );
      expect(whatsapps).toContain(recent);
      expect(whatsapps).not.toContain(theirs);

      const thisMonth = ids_(
        await followUps.activity(owner, { storeId, period: 'this_month' }),
      );
      expect(thisMonth).toContain(theirs);
      expect(thisMonth).not.toContain(old);
    });

    it('shows follow-ups set, and ticked off by whoever did it', async () => {
      const set = await log('follow_up', ids.repA, 0, 'Chase the deposit');
      const ticked = await log('follow_up', ids.repB, 0, 'Send swatches');
      await pool.query(
        `UPDATE deal_activities SET done_at = now(), meta = $2 WHERE id = $1`,
        [ticked, { doneBy: ids.repA }],
      );
      // Closed by a move: shown only when someone wrote in it.
      const blank = await log('follow_up', ids.repA, 0, '');
      const written = await log(
        'follow_up',
        ids.repA,
        0,
        'Deal has been closed',
      );
      await pool.query(
        `UPDATE deal_activities SET cancelled_at = now() WHERE id = ANY($1)`,
        [[blank, written]],
      );

      const { activities } = await followUps.activity(owner, {
        storeId,
        type: 'follow_up',
      });
      const find = (id: string) => activities.find((a) => a.id === id);
      expect(activities.every((a) => a.type === 'follow_up')).toBe(true);
      expect(find(set)).toMatchObject({
        event: 'set',
        body: 'Chase the deposit',
        cancelled: false,
        person: { id: ids.repA },
      });
      // Set by one person, ticked off by another.
      expect(find(ticked)).toMatchObject({
        event: 'set',
        person: { id: ids.repB },
      });
      expect(find(`${ticked}:done`)).toMatchObject({
        event: 'done',
        body: 'Send swatches',
        person: { id: ids.repA },
      });
      expect(find(blank)).toBeUndefined();
      expect(find(written)).toMatchObject({ cancelled: true });

      // A rep's ticks count as theirs.
      const funmi = await followUps.activity(owner, {
        storeId,
        personId: ids.repA,
        type: 'follow_up',
      });
      expect(funmi.activities.map((a) => a.id)).toContain(`${ticked}:done`);
    });

    it('records who ticks a follow-up off', async () => {
      const d = await followUps.list(owner, { tab: 'upcoming' });
      const row = d.followUps.find((f) => f.dealId === deal)!;
      await moves.completeFollowUp(owner, deal, row.id, {
        next: { dueOn: addDays(today, 30), body: null },
      });
      const { rows } = await pool.query(
        `SELECT meta->>'doneBy' AS by FROM deal_activities WHERE id = $1`,
        [row.id],
      );
      expect(rows[0].by).toBe(ids.owner);
    });

    it('is for people who see every deal', async () => {
      await expect(followUps.activity(repA, { storeId })).rejects.toThrow(
        ForbiddenException,
      );
    });
  });
});
