/**
 * Working together on a deal, against a real database: collaborators,
 * hand-over, follow-ups given to someone, and who's told.
 *
 * Access is SQL (an EXISTS on deal_collaborators inside the deal scope),
 * and the people who can be added are checked against real roles and
 * store access, so this runs for real. Audit, cache and S3 are stubbed;
 * the notifier is a spy, so the test can say who would be told.
 */
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { AdminCustomersService } from 'src/domains/customers/admin-customers.service';
import { AutomationSettingsService } from 'src/domains/automations/automation-settings.service';
import { DealAccessService } from 'src/domains/pipeline/deal-access.service';
import { PipelineService } from 'src/domains/pipeline/pipeline.service';
import { DealsService } from 'src/domains/pipeline/deals.service';
import { DealMovesService } from 'src/domains/pipeline/deal-moves.service';
import { DealActivitiesService } from 'src/domains/pipeline/deal-activities.service';
import { DealProductsService } from 'src/domains/pipeline/deal-products.service';
import { DealBulkService } from 'src/domains/pipeline/deal-bulk.service';
import { DealPeopleService } from 'src/domains/pipeline/deal-people.service';
import { FollowUpsService } from 'src/domains/pipeline/follow-ups.service';
import { addDays, lagosToday } from 'src/domains/pipeline/follow-up-rules';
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

describe('working together on a deal', () => {
  let pool: Pool;
  let pipeline: PipelineService;
  let deals: DealsService;
  let moves: DealMovesService;
  let activities: DealActivitiesService;
  let bulk: DealBulkService;
  let people: DealPeopleService;
  let followUps: FollowUpsService;
  const notifier = {
    addedToDeal: jest.fn(async () => undefined),
    handedOver: jest.fn(async () => undefined),
    followUpAssigned: jest.fn(async () => undefined),
  };

  const companyId = randomUUID();
  const storeId = randomUUID();
  const otherStoreId = randomUUID();
  const ids = {
    owner: randomUUID(),
    repA: randomUUID(),
    repB: randomUUID(),
    outsider: randomUUID(),
  };
  const manager = { id: ids.owner, companyId, permissions: MANAGER_PERMS };
  const repA = { id: ids.repA, companyId, permissions: SALES_PERMS };
  const repB = { id: ids.repB, companyId, permissions: SALES_PERMS };
  const today = lagosToday();
  let stageIds: Record<string, string>;

  beforeAll(async () => {
    pool = getPool();
    await cleanupTenants(pool);
    const db = drizzle(pool, { schema }) as any;

    const name = `${E2E_MARKER}-people-${randomUUID().slice(0, 8)}`;
    await pool.query(
      `INSERT INTO companies (id, name, slug, is_active, industry)
       VALUES ($1, $2, $2, true, 'home')`,
      [companyId, name],
    );
    const managerRole = randomUUID();
    const salesRole = randomUUID();
    await pool.query(
      `INSERT INTO company_roles (id, company_id, name, is_system)
       VALUES ($1, $3, 'owner', true), ($2, $3, 'sales', true)`,
      [managerRole, salesRole, companyId],
    );
    await pool.query(
      `INSERT INTO permissions (id, key) VALUES ($1, 'deals.read')
       ON CONFLICT (key) DO NOTHING`,
      [randomUUID()],
    );
    await pool.query(
      `INSERT INTO company_role_permissions (id, company_role_id, permission_id)
       SELECT gen_random_uuid(), r, p.id
       FROM unnest($1::uuid[]) AS r, permissions p WHERE p.key = 'deals.read'`,
      [[managerRole, salesRole]],
    );
    const userRows: [string, string, string][] = [
      [ids.owner, 'Amaka', managerRole],
      [ids.repA, 'Funmi', salesRole],
      [ids.repB, 'Kunle', salesRole],
      [ids.outsider, 'Tobi', salesRole],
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
    // Tobi works only in Abuja, so can't be added to a Lagos deal.
    await pool.query(
      `INSERT INTO user_store_access (id, user_id, store_id)
       VALUES (gen_random_uuid(), $1, $5), (gen_random_uuid(), $2, $5),
              (gen_random_uuid(), $3, $5), (gen_random_uuid(), $4, $6)`,
      [ids.owner, ids.repA, ids.repB, ids.outsider, storeId, otherStoreId],
    );

    const audit = { logAction: jest.fn(async () => undefined) } as any;
    const cache = { bumpCompanyVersion: jest.fn(async () => 1) } as any;
    const aws = {
      headObject: jest.fn(),
      getSignedUrl: jest.fn(async () => 'https://signed.test'),
      createPresignedPutUrl: jest.fn(),
    } as any;
    const customersService = {
      findOrCreateForGuestCheckout:
        AdminCustomersService.prototype.findOrCreateForGuestCheckout,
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
      notifier as any,
    );
    moves = new DealMovesService(db, access, audit);
    activities = new DealActivitiesService(
      db,
      access,
      aws,
      notifier as any,
      new AutomationSettingsService(db),
    );
    bulk = new DealBulkService(deals, moves, notifier as any);
    people = new DealPeopleService(db, access, notifier as any);
    followUps = new FollowUpsService(db, access);

    const p = await pipeline.setupFromTemplate(
      manager,
      storeId,
      'home_furnishings',
    );
    stageIds = Object.fromEntries(p.stages.map((s) => [s.name, s.id]));
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM companies WHERE id = $1`, [companyId]);
    await cleanupTenants(pool);
    await closePool();
  });

  beforeEach(() => {
    notifier.addedToDeal.mockClear();
    notifier.handedOver.mockClear();
    notifier.followUpAssigned.mockClear();
  });

  let phone = 100;
  const newDeal = (actor: typeof repA, customer: string) =>
    deals.create(actor, {
      storeId,
      title: 'Lobby refit',
      valueMinor: 90_000_000,
      source: 'referral',
      customer: { name: customer, phone: `0803 456 7${phone++}` },
      nextFollowUpOn: addDays(today, 2),
    });

  const openFollowUps = async (dealId: string) =>
    (
      await pool.query(
        `SELECT assigned_to_user_id AS who, body FROM deal_activities
         WHERE deal_id = $1 AND type = 'follow_up'
           AND done_at IS NULL AND cancelled_at IS NULL
         ORDER BY due_at`,
        [dealId],
      )
    ).rows as { who: string | null; body: string | null }[];

  let cedar: string;

  describe('adding people', () => {
    beforeAll(async () => {
      cedar = (await newDeal(repA, 'Cedar Court Hotel')).deal.id;
    });

    it("keeps another rep's deal hidden until they're added", async () => {
      await expect(deals.getDetail(repB, cedar)).rejects.toThrow(
        NotFoundException,
      );

      const list = await people.add(repA, cedar, ids.repB);
      expect(list.map((p) => p.name)).toEqual(['Kunle']);
      expect(notifier.addedToDeal).toHaveBeenCalledWith(repA, cedar, ids.repB);

      const detail = await deals.getDetail(repB, cedar);
      expect(detail.collaborators.map((c) => c.id)).toEqual([ids.repB]);
      expect(detail.can.managePeople).toBe(false);
      expect((await deals.getDetail(repA, cedar)).can.managePeople).toBe(true);
    });

    it('puts it in their Mine on the board and the list', async () => {
      const board = await deals.board(repB, { storeId, whose: 'mine' });
      const cards = (board as any).stages.flatMap((s: any) => s.deals);
      expect(cards.map((d: any) => d.id)).toContain(cedar);

      const list = await deals.list(manager, { storeId, whose: 'mine' });
      expect(list.deals.map((d) => d.id)).not.toContain(cedar);
    });

    it('lets a collaborator log and move, but not add people or hand over', async () => {
      await activities.create(repB, cedar, {
        type: 'note',
        body: 'Called about the swatches',
      });
      const { version } = await deals.getDetail(repB, cedar).then((d) => ({
        version: d.deal.version,
      }));
      await moves.move(repB, cedar, {
        stageId: stageIds.Consultation,
        version,
        nextFollowUpOn: addDays(today, 3),
      });

      await expect(people.add(repB, cedar, ids.owner)).rejects.toThrow(
        ForbiddenException,
      );
      const current = (await deals.getDetail(repB, cedar)).deal.version;
      await expect(
        deals.update(repB, cedar, { version: current, ownerUserId: ids.repB }),
      ).rejects.toThrow(ForbiddenException);
    });

    it("refuses someone who can't work in the store, and the owner", async () => {
      await expect(people.add(repA, cedar, ids.outsider)).rejects.toThrow(
        BadRequestException,
      );
      await expect(people.add(repA, cedar, ids.repA)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('writes who was added on the timeline', async () => {
      const { rows } = await pool.query(
        `SELECT meta FROM deal_activities
         WHERE deal_id = $1 AND type = 'field_change'
           AND meta->>'field' = 'collaborators'`,
        [cedar],
      );
      expect(rows.map((r) => r.meta.added?.name)).toEqual(['Kunle']);
    });
  });

  describe('follow-ups for someone', () => {
    it('gives one to a collaborator and tells them', async () => {
      await activities.create(repA, cedar, {
        type: 'follow_up',
        body: 'Send the fabric swatches',
        dueOn: addDays(today, 1),
        assignedToUserId: ids.repB,
      });
      const open = await openFollowUps(cedar);
      expect(open.find((f) => f.body === 'Send the fabric swatches')?.who).toBe(
        ids.repB,
      );
      expect(notifier.followUpAssigned).toHaveBeenCalledWith(repA, {
        dealId: cedar,
        userId: ids.repB,
        dueOn: addDays(today, 1),
        body: 'Send the fabric swatches',
      });

      // It's on Kunle's own Follow-ups list.
      const mine = await followUps.list(repB, { tab: 'upcoming' });
      expect(mine.followUps.map((f) => f.body)).toContain(
        'Send the fabric swatches',
      );
    });

    it('a collaborator handing one to the owner tells the owner', async () => {
      await activities.create(repB, cedar, {
        type: 'follow_up',
        body: 'Confirm the delivery date',
        dueOn: addDays(today, 4),
      });
      expect(notifier.followUpAssigned).toHaveBeenCalledWith(
        repB,
        expect.objectContaining({ userId: ids.repA }),
      );
    });

    it("adds someone who isn't on the deal, but only for the owner or a manager", async () => {
      const other = (await newDeal(repA, 'Palmgrove Suites')).deal.id;
      await people.add(repA, other, ids.repB);
      await expect(
        activities.create(repB, other, {
          type: 'follow_up',
          dueOn: addDays(today, 1),
          assignedToUserId: ids.owner,
        }),
      ).rejects.toThrow(ForbiddenException);

      await activities.create(manager, other, {
        type: 'follow_up',
        dueOn: addDays(today, 1),
        assignedToUserId: ids.owner,
      });
      const detail = await deals.getDetail(repA, other);
      expect(detail.collaborators.map((c) => c.id).sort()).toEqual(
        [ids.owner, ids.repB].sort(),
      );
      // Asked to tell the manager about their own follow-up, which the
      // notifier skips (deal-notifier.spec.ts).
      expect(notifier.followUpAssigned).toHaveBeenCalledWith(
        manager,
        expect.objectContaining({ userId: ids.owner }),
      );
    });
  });

  describe('hand-over', () => {
    it('keeps the previous owner on the deal and tells the new one', async () => {
      const version = (await deals.getDetail(manager, cedar)).deal.version;
      const detail = await deals.update(manager, cedar, {
        version,
        ownerUserId: ids.repB,
      });

      expect(detail.deal.owner?.id).toBe(ids.repB);
      // Funmi stays on; Kunle, now the owner, is no longer a collaborator.
      expect(detail.collaborators.map((c) => c.id)).toEqual([ids.repA]);
      expect(notifier.handedOver).toHaveBeenCalledWith(
        manager,
        [cedar],
        ids.repB,
      );
      // Funmi can still open it.
      await expect(deals.getDetail(repA, cedar)).resolves.toBeTruthy();

      const { rows } = await pool.query(
        `SELECT meta FROM deal_activities
         WHERE deal_id = $1 AND meta->>'field' = 'ownerUserId'`,
        [cedar],
      );
      expect(rows[0].meta).toMatchObject({
        fromName: 'Funmi',
        toName: 'Kunle',
      });
    });

    it('sends one message for a bulk hand-over', async () => {
      const a = await newDeal(repA, 'Kemi Lawal');
      const b = await newDeal(repA, 'Tunde Bakare');
      await bulk.run(manager, {
        action: 'owner',
        ownerUserId: ids.repB,
        deals: [
          { id: a.deal.id, version: a.deal.version },
          { id: b.deal.id, version: b.deal.version },
        ],
      });
      expect(notifier.handedOver).toHaveBeenCalledTimes(1);
      expect(notifier.handedOver).toHaveBeenCalledWith(
        manager,
        [a.deal.id, b.deal.id],
        ids.repB,
      );
    });

    it('tells someone a deal was made for them', async () => {
      await deals.create(manager, {
        storeId,
        title: 'Show flat styling',
        source: 'referral',
        customer: { name: 'Banjo Design Studio', phone: '0803 456 7999' },
        ownerUserId: ids.repA,
        nextFollowUpOn: addDays(today, 1),
      });
      expect(notifier.handedOver).toHaveBeenCalledWith(
        manager,
        [expect.any(String)],
        ids.repA,
      );
    });
  });

  describe('taking people off', () => {
    it('gives their open follow-ups to the owner, and they lose sight of it', async () => {
      // Kunle owns Cedar Court now; Funmi is a collaborator. Give Funmi a
      // follow-up, then take her off.
      await activities.create(repB, cedar, {
        type: 'follow_up',
        body: 'Chase the board sign-off',
        dueOn: addDays(today, 2),
        assignedToUserId: ids.repA,
      });
      await people.remove(repB, cedar, ids.repA);

      const open = await openFollowUps(cedar);
      expect(open.find((f) => f.body === 'Chase the board sign-off')?.who).toBe(
        ids.repB,
      );
      await expect(deals.getDetail(repA, cedar)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('lets someone leave a deal themselves, and nobody else take others off', async () => {
      const deal = (await newDeal(repA, 'Ngozi Eze')).deal.id;
      await people.add(repA, deal, ids.repB);
      await expect(people.remove(repB, deal, ids.repA)).rejects.toThrow(
        ForbiddenException,
      );
      await people.remove(repB, deal, ids.repB);
      await expect(deals.getDetail(repB, deal)).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
