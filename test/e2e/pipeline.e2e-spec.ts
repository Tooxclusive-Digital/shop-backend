/**
 * Follow-ups pipeline, against a real database.
 *
 * The services lean on SQL a mocked chain can't check: the per-stage
 * ranking on the board, the filtered aggregates in its figures, the
 * (store_id, stage_id) foreign key, row locks and the follow-up mirror.
 * So they run here for real, with only audit, cache and S3 stubbed.
 */
import {
  BadRequestException,
  ConflictException,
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
import { STALE_DEAL_MESSAGE } from 'src/domains/pipeline/deal-moves.service';
import {
  addDays,
  lagosDayStart,
  lagosMonthStart,
  lagosToday,
  nextMonth,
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

describe('follow-ups pipeline', () => {
  let pool: Pool;
  let pipeline: PipelineService;
  let deals: DealsService;
  let moves: DealMovesService;
  let activities: DealActivitiesService;
  let productsService: DealProductsService;
  let bulk: DealBulkService;

  const companyId = randomUUID();
  const storeId = randomUUID();
  const otherStoreId = randomUUID();
  const ids = {
    owner: randomUUID(),
    repA: randomUUID(),
    repB: randomUUID(),
    outsider: randomUUID(),
  };
  const owner = { id: ids.owner, companyId, permissions: MANAGER_PERMS };
  const repA = { id: ids.repA, companyId, permissions: SALES_PERMS };
  const repB = { id: ids.repB, companyId, permissions: SALES_PERMS };
  const outsider = { id: ids.outsider, companyId, permissions: SALES_PERMS };

  const today = lagosToday();
  const dayStart = (d: string) => lagosDayStart(d).toISOString();

  let stageIds: Record<string, string>;
  let pipelineId: string;
  let otherStoreStageId: string;

  // Invoices (and orders) restrict deleting their company, so they go
  // first, for this run and any earlier one that stopped half way.
  const clearMoney = async (p: Pool) => {
    for (const table of ['invoices', 'orders']) {
      await p.query(
        `DELETE FROM ${table} WHERE company_id IN
           (SELECT id FROM companies WHERE name LIKE $1)`,
        [`${E2E_MARKER}-pipeline-%`],
      );
    }
  };

  beforeAll(async () => {
    pool = getPool();
    await clearMoney(pool);
    await cleanupTenants(pool);
    const db = drizzle(pool, { schema }) as any;

    const suffix = randomUUID().slice(0, 8);
    const name = `${E2E_MARKER}-pipeline-${suffix}`;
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
    // The outsider works in the company but not in either store.
    await pool.query(
      `INSERT INTO user_store_access (id, user_id, store_id)
       VALUES (gen_random_uuid(), $1, $4), (gen_random_uuid(), $1, $5),
              (gen_random_uuid(), $2, $4), (gen_random_uuid(), $3, $4)`,
      [ids.owner, ids.repA, ids.repB, storeId, otherStoreId],
    );

    const audit = { logAction: jest.fn(async () => undefined) } as any;
    const cache = { bumpCompanyVersion: jest.fn(async () => 1) } as any;
    const aws = {
      headObject: jest.fn(),
      getSignedUrl: jest.fn(async () => 'https://signed.test'),
      createPresignedPutUrl: jest.fn(),
    } as any;
    // The guest-checkout matcher only uses the transaction it's handed.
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
    productsService = new DealProductsService(db, access, audit);
    deals = new DealsService(
      db,
      access,
      pipeline,
      customersService,
      productsService,
      cache,
      audit,
      notifier,
    );
    moves = new DealMovesService(db, access, audit);
    activities = new DealActivitiesService(
      db,
      access,
      aws,
      notifier,
      new AutomationSettingsService(db),
    );
    bulk = new DealBulkService(deals, moves, notifier);
  });

  afterAll(async () => {
    await clearMoney(pool);
    await pool.query(`DELETE FROM companies WHERE id = $1`, [companyId]);
    await cleanupTenants(pool);
    await closePool();
  });

  const nextFollowUp = async (dealId: string) => {
    const r = await pool.query(
      `SELECT next_follow_up_at, version, stage_id FROM deals WHERE id = $1`,
      [dealId],
    );
    return r.rows[0] as {
      next_follow_up_at: Date | null;
      version: number;
      stage_id: string;
    };
  };

  const newDeal = (actor = repA, extra: Record<string, unknown> = {}) =>
    deals.create(actor, {
      storeId,
      title: 'Dining set and rug',
      valueMinor: 148_000_000,
      source: 'whatsapp',
      customer: { name: 'Adaeze Okafor', phone: '0803 456 7812' },
      ...extra,
    });

  describe('setting up', () => {
    it('offers the template that matches the industry', async () => {
      const p = await pipeline.getPipeline(owner, storeId);
      expect(p.isSetUp).toBe(false);
      expect((p as any).suggestedTemplateKey).toBe('home_furnishings');
    });

    it('creates the stages once, and only once', async () => {
      const p = await pipeline.setupFromTemplate(
        owner,
        storeId,
        'home_furnishings',
      );
      expect(p.isSetUp).toBe(true);
      expect(p.stages.map((s) => s.name)).toEqual([
        'Enquiry',
        'Consultation',
        'Quote sent',
        'Deciding',
        'Confirmed',
        'On hold',
        'Delivered',
        'Lost',
      ]);
      stageIds = Object.fromEntries(p.stages.map((s) => [s.name, s.id]));
      pipelineId = (p as any).pipelineId;
      expect((p as any).pipelines.map((x: any) => x.name)).toEqual(['Sales']);

      await expect(
        pipeline.setupFromTemplate(owner, storeId, 'general'),
      ).rejects.toThrow(ConflictException);

      const other = await pipeline.setupFromTemplate(
        owner,
        otherStoreId,
        'general',
      );
      otherStoreStageId = other.stages[0].id;
    });

    it('refuses someone who does not work in the store', async () => {
      await expect(pipeline.getPipeline(outsider, storeId)).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('quick-add', () => {
    let first: Awaited<ReturnType<DealsService['create']>>;

    it('creates the customer and the first follow-up', async () => {
      first = await newDeal();
      expect(first.stage?.name).toBe('Enquiry');
      expect(first.customer?.displayName).toBe('Adaeze Okafor');
      expect(first.deal.owner?.id).toBe(ids.repA);
      // Enquiry follows up after one day.
      expect(new Date(first.deal.nextFollowUpAt!).toISOString()).toBe(
        dayStart(addDays(today, 1)),
      );
      expect(first.nextFollowUp?.assignee?.id).toBe(ids.repA);
    });

    it('shows what the customer has bought, in minor units', async () => {
      const customerId = first.customer!.id;
      // Order totals are stored in naira; invoice amounts in kobo.
      await pool.query(
        `INSERT INTO orders (id, order_number, company_id, store_id, customer_id, status, channel, currency,
                             subtotal, discount_total, tax_total, shipping_total, total)
         VALUES ($1, 'ORD-E2E-1', $2, $3, $4, 'fulfilled', 'pos', 'NGN', 250000, 0, 0, 0, 250000),
                ($5, 'ORD-E2E-2', $2, $3, $4, 'cancelled', 'pos', 'NGN', 90000, 0, 0, 0, 90000)`,
        [randomUUID(), companyId, storeId, customerId, randomUUID()],
      );
      await pool.query(
        `INSERT INTO invoices (id, company_id, store_id, customer_id, status, number, currency,
                               total_minor, paid_minor, balance_minor, issued_at)
         VALUES ($1, $2, $3, $4, 'partially_paid', 'INV-E2E-1', 'NGN', 64000000, 30000000, 34000000, now())`,
        [randomUUID(), companyId, storeId, customerId],
      );

      const d = await deals.getDetail(repA, first.deal.id);
      expect(d.customerStats.ordersCount).toBe(1);
      expect(d.customerStats.spentMinor).toBe(25_000_000);
      expect(d.customerStats.unpaidMinor).toBe(34_000_000);
      expect(d.customerStats.recentOrders[0].totalMinor).toBe(25_000_000);
      expect(d.customerStats.openInvoices[0].number).toBe('INV-E2E-1');
    });

    it('finds the customer however the number is typed', async () => {
      const match = await deals.matchCustomer(
        repA,
        storeId,
        '+234 803 456 7812',
      );
      expect(match.customer?.id).toBe(first.customer?.id);
      expect((match as any).openDeal?.id).toBe(first.deal.id);
    });

    it('reuses the customer instead of creating a second', async () => {
      const second = await newDeal(repA, { title: 'Bedside tables' });
      expect(second.customer?.id).toBe(first.customer?.id);
      const r = await pool.query(
        `SELECT count(*)::int AS n FROM customers WHERE company_id = $1`,
        [companyId],
      );
      expect(r.rows[0].n).toBe(1);
    });

    it("won't let a rep add a deal for someone else", async () => {
      await expect(newDeal(repA, { ownerUserId: ids.repB })).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('lists only people who can take deals in the store', async () => {
      const people = await deals.assignableUsers(owner, storeId);
      expect(people.map((p) => p.id).sort()).toEqual(
        [ids.owner, ids.repA, ids.repB].sort(),
      );
    });
  });

  describe('who sees what', () => {
    it('shows a rep their own deals and nobody else', async () => {
      const mine = await deals.board(repA, { storeId, whose: 'everyone' });
      expect((mine as any).whose).toBe('mine');
      expect((mine as any).summary.openCount).toBe(2);

      const theirs = await deals.board(repB, { storeId });
      expect((theirs as any).summary.openCount).toBe(0);
    });

    it("hides another rep's deal as if it didn't exist", async () => {
      const board = await deals.board(owner, { storeId });
      const dealId = (board as any).stages[0].deals[0].id;
      await expect(deals.getDetail(repB, dealId)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('shows a manager everyone', async () => {
      const board: any = await deals.board(owner, { storeId });
      const enquiry = board.stages.find((s: any) => s.name === 'Enquiry');
      expect(enquiry.count).toBe(2);
      expect(enquiry.totalMinor).toBe(2 * 148_000_000);
      expect(board.summary.dueToday).toBe(0);
      // Live columns only; Delivered and Lost are drop zones.
      expect(board.stages.map((s: any) => s.type)).not.toContain('won');
      expect(board.closedStages.map((s: any) => [s.name, s.count])).toEqual([
        ['Delivered', 0],
        ['Lost', 0],
      ]);
    });

    it('pages a long column', async () => {
      const board: any = await deals.board(owner, { storeId, perStage: 1 });
      const enquiry = board.stages.find((s: any) => s.name === 'Enquiry');
      expect(enquiry.deals).toHaveLength(1);
      expect(enquiry.hasMore).toBe(true);

      const rest = await deals.column(owner, {
        storeId,
        stageId: enquiry.id,
        offset: 1,
        limit: 1,
      });
      expect(rest.deals).toHaveLength(1);
      expect(rest.deals[0].id).not.toBe(enquiry.deals[0].id);
      expect(rest.hasMore).toBe(false);
    });
  });

  describe('moving a deal', () => {
    let dealId: string;

    beforeAll(async () => {
      const d = await newDeal(repA, { title: 'Lobby refit' });
      dealId = d.deal.id;
    });

    it("applies the stage's default follow-up and logs the move", async () => {
      const before = await nextFollowUp(dealId);
      const r = await moves.move(repA, dealId, {
        stageId: stageIds['Quote sent'],
        version: before.version,
      });
      const after = await nextFollowUp(dealId);
      expect(after.stage_id).toBe(stageIds['Quote sent']);
      expect(after.version).toBe(before.version + 1);
      expect(new Date(after.next_follow_up_at!).toISOString()).toBe(
        dayStart(addDays(today, 3)),
      );
      expect(r.moveId).toBeTruthy();

      // The Enquiry follow-up was replaced, not left behind.
      const open = await pool.query(
        `SELECT count(*)::int AS n FROM deal_activities
         WHERE deal_id = $1 AND type = 'follow_up'
           AND done_at IS NULL AND cancelled_at IS NULL`,
        [dealId],
      );
      expect(open.rows[0].n).toBe(1);
    });

    it('refuses a move made from a stale board', async () => {
      await expect(
        moves.move(repA, dealId, { stageId: stageIds['Deciding'], version: 1 }),
      ).rejects.toThrow(ConflictException);
    });

    it("refuses a stage from another store's pipeline", async () => {
      await expect(
        moves.move(owner, dealId, { stageId: otherStoreStageId }),
      ).rejects.toThrow(BadRequestException);
    });

    it('needs a reason to go on hold, and takes the date from it', async () => {
      await expect(
        moves.move(repA, dealId, { stageId: stageIds['On hold'] }),
      ).rejects.toThrow(BadRequestException);

      await moves.move(repA, dealId, {
        stageId: stageIds['On hold'],
        onHoldReason: 'not_ready',
      });
      const after = await nextFollowUp(dealId);
      expect(new Date(after.next_follow_up_at!).toISOString()).toBe(
        dayStart(addDays(today, 30)),
      );
    });

    it('undoes the latest move exactly', async () => {
      const r = await moves.move(repA, dealId, {
        stageId: stageIds['Deciding'],
        nextFollowUpOn: addDays(today, 5),
      });
      await moves.undoMove(repA, dealId, r.moveId!);

      const after = await nextFollowUp(dealId);
      expect(after.stage_id).toBe(stageIds['On hold']);
      expect(new Date(after.next_follow_up_at!).toISOString()).toBe(
        dayStart(addDays(today, 30)),
      );
      const d = await deals.getDetail(repA, dealId);
      expect(d.deal.onHoldReason).toBe('not_ready');

      // The move is gone from the timeline, and can't be undone twice.
      await expect(moves.undoMove(repA, dealId, r.moveId!)).rejects.toThrow(
        ConflictException,
      );
    });

    it('closes every follow-up when the deal is lost', async () => {
      await expect(
        moves.move(repA, dealId, { stageId: stageIds['Lost'] }),
      ).rejects.toThrow(BadRequestException);

      await moves.move(repA, dealId, {
        stageId: stageIds['Lost'],
        lostReason: 'price',
        lostNote: 'Went with a cheaper store',
      });
      const after = await nextFollowUp(dealId);
      expect(after.next_follow_up_at).toBeNull();
      const d = await deals.getDetail(repA, dealId);
      expect(d.deal.lostReason).toBe('price');
      expect(d.deal.lostAt).toBeTruthy();
    });
  });

  describe('editing and the timeline', () => {
    let dealId: string;

    beforeAll(async () => {
      dealId = (await newDeal(repA, { title: 'Curtains' })).deal.id;
    });

    it('records each changed field, and refuses a stale edit', async () => {
      const before = await nextFollowUp(dealId);
      await deals.update(repA, dealId, {
        version: before.version,
        title: 'Curtains for three rooms',
        valueMinor: 65_000_000,
      });

      const changes = await pool.query(
        `SELECT meta->>'field' AS field FROM deal_activities
         WHERE deal_id = $1 AND type = 'field_change' ORDER BY meta->>'field'`,
        [dealId],
      );
      expect(changes.rows.map((r) => r.field)).toEqual(['title', 'valueMinor']);

      await expect(
        deals.update(repA, dealId, { version: before.version, title: 'Old' }),
      ).rejects.toThrow(ConflictException);
    });

    it('only lets a manager hand a deal over', async () => {
      const v = (await nextFollowUp(dealId)).version;
      await expect(
        deals.update(repA, dealId, { version: v, ownerUserId: ids.repB }),
      ).rejects.toThrow(ForbiddenException);

      await deals.update(owner, dealId, { version: v, ownerUserId: ids.repB });
      const d = await deals.getDetail(owner, dealId);
      expect(d.deal.owner?.id).toBe(ids.repB);
      // The follow-up went with the deal.
      expect(d.nextFollowUp?.assignee?.id).toBe(ids.repB);
    });

    it('logs a note and keeps it on the timeline', async () => {
      await activities.create(owner, dealId, {
        type: 'whatsapp',
        body: 'Wants a darker fabric',
      });
      const t = await activities.list(owner, dealId);
      expect(t.activities[0].type).toBe('whatsapp');
      expect(t.activities.map((a) => a.type)).toContain('created');
    });

    it("won't tick off the last follow-up without the next one", async () => {
      const d = await deals.getDetail(owner, dealId);
      const fu = d.nextFollowUp!.id;
      await expect(
        moves.completeFollowUp(owner, dealId, fu, {}),
      ).rejects.toThrow(BadRequestException);

      const r = await moves.completeFollowUp(owner, dealId, fu, {
        next: { dueOn: addDays(today, 7), body: 'Send swatches' },
      });
      expect(new Date(r.nextFollowUpAt!).toISOString()).toBe(
        dayStart(addDays(today, 7)),
      );
    });

    it('logs what happened as a follow-up is ticked off', async () => {
      const fu = (await deals.getDetail(owner, dealId)).nextFollowUp!.id;
      await moves.completeFollowUp(owner, dealId, fu, {
        outcome: { type: 'call', body: '  Swatches arrive on Friday  ' },
        next: { dueOn: addDays(today, 5), body: 'Ask which one' },
      });

      const t = await activities.list(owner, dealId);
      const call = t.activities.findIndex((a) => a.type === 'call');
      const done = t.activities.findIndex((a) => a.id === fu);
      expect(t.activities[call]).toMatchObject({
        body: 'Swatches arrive on Friday',
        createdBy: { id: owner.id },
        meta: { followUpId: fu },
      });
      // Above the tick it came from.
      expect(call).toBeLessThan(done);
    });

    it('splits the timeline into tabs, with a count for each', async () => {
      const all = await activities.list(owner, dealId);
      expect(all.counts).toEqual({
        notes: 0,
        activities: 2,
        followUps: 3,
        stages: 1,
        files: 0,
      });

      const logged = await activities.list(owner, dealId, {
        tab: 'activities',
      });
      expect(logged.activities.map((a) => a.type).sort()).toEqual([
        'call',
        'whatsapp',
      ]);
      const stages = await activities.list(owner, dealId, { tab: 'stages' });
      expect(stages.activities.map((a) => a.type)).toEqual(['created']);
      // Older pages don't count again.
      const older = await activities.list(owner, dealId, {
        before: new Date().toISOString(),
      });
      expect(older).not.toHaveProperty('counts');
    });

    it('snoozes a follow-up', async () => {
      const d = await deals.getDetail(owner, dealId);
      const r = await moves.snoozeFollowUp(owner, dealId, d.nextFollowUp!.id, {
        dueOn: addDays(today, 2),
      });
      expect(new Date(r.nextFollowUpAt!).toISOString()).toBe(
        dayStart(addDays(today, 2)),
      );
    });

    it('archives off the board and restores with a follow-up', async () => {
      await deals.archive(owner, dealId, undefined);
      const board: any = await deals.board(owner, { storeId });
      const ids = board.stages.flatMap((s: any) =>
        s.deals.map((x: any) => x.id),
      );
      expect(ids).not.toContain(dealId);
      expect((await nextFollowUp(dealId)).next_follow_up_at).toBeNull();

      await deals.restore(owner, dealId, undefined);
      expect((await nextFollowUp(dealId)).next_follow_up_at).not.toBeNull();
    });
  });

  describe('products on a deal', () => {
    const bed = randomUUID();
    const pillow = randomUUID();
    const elsewhere = randomUUID();
    let dealId: string;

    beforeAll(async () => {
      const product = randomUUID();
      const otherProduct = randomUUID();
      await pool.query(
        `INSERT INTO products (id, company_id, store_id, name, slug)
         VALUES ($1, $3, $4, 'Oak king bed', $6),
                ($2, $3, $5, 'Abuja-only stool', $7)`,
        [
          product,
          otherProduct,
          companyId,
          storeId,
          otherStoreId,
          `bed-${product.slice(0, 8)}`,
          `stool-${otherProduct.slice(0, 8)}`,
        ],
      );
      // Catalogue prices are naira; the pillow is on sale.
      await pool.query(
        `INSERT INTO product_variants (id, company_id, product_id, store_id, title, sku, regular_price, sale_price)
         VALUES ($1, $4, $5, $6, 'Queen', 'BED-Q', 250000, NULL),
                ($2, $4, $5, $6, 'Pillow pair', 'PIL-2', 20000, 18000),
                ($3, $4, $7, $8, 'Default Title', NULL, 15000, NULL)`,
        [
          bed,
          pillow,
          elsewhere,
          companyId,
          product,
          storeId,
          otherProduct,
          otherStoreId,
        ],
      );
      const location = randomUUID();
      await pool.query(
        `INSERT INTO inventory_locations (id, company_id, store_id, name)
         VALUES ($1, $2, $3, 'Lekki showroom')`,
        [location, companyId, storeId],
      );
      await pool.query(
        `INSERT INTO inventory_items (id, company_id, store_id, product_variant_id, location_id, available, reserved, safety_stock)
         VALUES ($1, $3, $4, $5, $6, 5, 1, 0), ($2, $3, $4, $7, $6, 0, 0, 0)`,
        [randomUUID(), randomUUID(), companyId, storeId, bed, location, pillow],
      );
    });

    it('prices from the catalogue in kobo, and names and values the deal from its products', async () => {
      const d = await newDeal(repA, {
        title: undefined,
        valueMinor: undefined,
        customer: { name: 'Cedar Court Hotel', phone: '0803 555 0142' },
        products: [
          { variantId: bed, quantity: 2 },
          { variantId: pillow, quantity: 4 },
          { name: 'Delivery to Ikoyi', quantity: 1, unitPriceMinor: 1_500_000 },
        ],
      });
      dealId = d.deal.id;
      expect(d.deal.title).toBe('Oak king bed — Queen and 2 more');
      expect(d.deal.valueFollowsProducts).toBe(true);
      // 2 × ₦250,000 + 4 × ₦18,000 (sale) + ₦15,000
      expect(d.deal.valueMinor).toBe(
        2 * 25_000_000 + 4 * 1_800_000 + 1_500_000,
      );
      expect(d.products.map((p) => [p.name, p.inStock])).toEqual([
        ['Oak king bed — Queen', 4],
        ['Oak king bed — Pillow pair', 0],
        ['Delivery to Ikoyi', null],
      ]);
    });

    it("won't take another store's product", async () => {
      await expect(
        newDeal(repA, { products: [{ variantId: elsewhere, quantity: 1 }] }),
      ).rejects.toThrow(BadRequestException);
    });

    it('values a deal added with nothing from the products added later', async () => {
      const added = await deals.create(repA, {
        storeId,
        title: 'Just a name so far',
        customer: { name: 'Ngozi Eze', phone: '0805 111 2233' },
      });
      expect(added.deal.valueMinor).toBe(0);
      expect(added.deal.valueFollowsProducts).toBe(true);

      await productsService.replace(repA, added.deal.id, {
        version: added.deal.version,
        items: [{ variantId: bed, quantity: 2 }],
      });
      const d = await deals.getDetail(repA, added.deal.id);
      expect(d.deal.valueMinor).toBe(2 * 25_000_000);
    });

    it('keeps the value in step with the products until someone types one', async () => {
      let v = (await nextFollowUp(dealId)).version;
      await productsService.replace(repA, dealId, {
        version: v,
        items: [{ variantId: bed, quantity: 3 }],
      });
      let d = await deals.getDetail(repA, dealId);
      expect(d.deal.valueMinor).toBe(3 * 25_000_000);

      await deals.update(repA, dealId, {
        version: d.deal.version,
        valueMinor: 70_000_000,
      });
      v = (await nextFollowUp(dealId)).version;
      await productsService.replace(repA, dealId, {
        version: v,
        items: [{ variantId: bed, quantity: 1 }],
      });
      d = await deals.getDetail(repA, dealId);
      expect(d.deal.valueFollowsProducts).toBe(false);
      expect(d.deal.valueMinor).toBe(70_000_000);

      await deals.update(repA, dealId, {
        version: d.deal.version,
        valueFollowsProducts: true,
      });
      d = await deals.getDetail(repA, dealId);
      expect(d.deal.valueMinor).toBe(25_000_000);
    });

    it('refreshes catalogue prices when they move', async () => {
      await pool.query(
        `UPDATE product_variants SET regular_price = 260000 WHERE id = $1`,
        [bed],
      );
      let d = await deals.getDetail(repA, dealId);
      expect(d.products[0].currentPriceMinor).toBe(26_000_000);
      expect(d.products[0].unitPriceMinor).toBe(25_000_000);

      const r = await productsService.refreshPrices(
        repA,
        dealId,
        d.deal.version,
      );
      expect(r.changed).toBe(1);
      d = await deals.getDetail(repA, dealId);
      expect(d.products[0].unitPriceMinor).toBe(26_000_000);
      expect(d.deal.valueMinor).toBe(26_000_000);
    });

    it('refuses a product edit made against an older version', async () => {
      await expect(
        productsService.replace(repA, dealId, { version: 1, items: [] }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('the list and bulk actions', () => {
    const titles = (rows: { title: string }[]) => rows.map((r) => r.title);
    const listed = (actor = owner, extra: Record<string, unknown> = {}) =>
      deals.list(actor, { storeId, q: 'Listed', ...extra });

    beforeAll(async () => {
      for (const [title, valueMinor] of [
        ['Listed A', 100_000],
        ['Listed B', 300_000],
        ['Listed C', 200_000],
      ] as const) {
        await newDeal(owner, { title, valueMinor });
      }
    });

    it('lists live deals across stages, sorted either way and paged', async () => {
      const byValue = await listed(owner, { sort: 'value' });
      expect(titles(byValue.deals)).toEqual([
        'Listed B',
        'Listed C',
        'Listed A',
      ]);
      expect(byValue.total).toBe(3);

      const cheapest = await listed(owner, { sort: 'value', dir: 'asc' });
      expect(titles(cheapest.deals)[0]).toBe('Listed A');

      const first = await listed(owner, { sort: 'value', limit: 2 });
      expect(first.deals).toHaveLength(2);
      expect(first.hasMore).toBe(true);
      const rest = await listed(owner, {
        sort: 'value',
        limit: 2,
        offset: 2,
      });
      expect(titles(rest.deals)).toEqual(['Listed A']);
      expect(rest.hasMore).toBe(false);
    });

    it('moves the ticked deals and skips one someone else changed', async () => {
      const { deals: rows } = await listed();
      const a = rows.find((r) => r.title === 'Listed A')!;
      const r = await bulk.run(owner, {
        action: 'move',
        stageId: stageIds['Consultation'],
        deals: rows.map((d) => ({
          id: d.id,
          version: d.id === a.id ? d.version + 5 : d.version,
        })),
      });
      expect(r.done).toHaveLength(2);
      expect(r.done.every((d) => d.moveId)).toBe(true);
      expect(r.failed).toEqual([{ id: a.id, message: STALE_DEAL_MESSAGE }]);

      const there = await listed(owner, {
        stageId: stageIds['Consultation'],
        sort: 'customer',
      });
      expect(titles(there.deals).sort()).toEqual(['Listed B', 'Listed C']);
    });

    it('snoozes, hands over and archives in bulk', async () => {
      const ref = async (title: string) => {
        const d = (await listed()).deals.find((x) => x.title === title)!;
        return { id: d.id, version: d.version };
      };

      const b = await ref('Listed B');
      const snoozed = await bulk.run(owner, {
        action: 'snooze',
        dueOn: addDays(today, 9),
        deals: [b],
      });
      expect(snoozed.failed).toEqual([]);
      expect(
        new Date((await nextFollowUp(b.id)).next_follow_up_at!).toISOString(),
      ).toBe(dayStart(addDays(today, 9)));

      await bulk.run(owner, {
        action: 'owner',
        ownerUserId: ids.repB,
        deals: [await ref('Listed B')],
      });
      expect(titles((await listed(repB)).deals)).toEqual(['Listed B']);

      // A rep can't hand deals over; each is refused, not the batch.
      const handOver = await bulk.run(repB, {
        action: 'owner',
        ownerUserId: ids.repA,
        deals: [await ref('Listed B')],
      });
      expect(handOver.done).toEqual([]);
      expect(handOver.failed).toHaveLength(1);

      const c = await ref('Listed C');
      await bulk.run(owner, { action: 'archive', deals: [c] });
      expect(titles((await listed()).deals)).not.toContain('Listed C');
      expect(titles((await listed(owner, { archived: true })).deals)).toEqual([
        'Listed C',
      ]);
    });

    it('lists won deals apart from the live ones', async () => {
      const a = (await listed()).deals.find((x) => x.title === 'Listed A')!;
      await moves.move(owner, a.id, { stageId: stageIds['Delivered'] });
      expect(titles((await listed()).deals)).not.toContain('Listed A');
      expect(titles((await listed(owner, { closed: true })).deals)).toEqual([
        'Listed A',
      ]);
    });

    it('ends the board with won, lost and archived columns', async () => {
      const board: any = await deals.board(owner, { storeId, q: 'Listed' });
      const delivered = board.closedStages.find(
        (s: any) => s.name === 'Delivered',
      );
      expect(titles(delivered.deals)).toEqual(['Listed A']);
      expect(delivered.hasMore).toBe(false);
      expect(titles(board.archived.deals)).toEqual(['Listed C']);
      expect(board.archived.count).toBe(1);

      const archivedPage = await deals.column(owner, {
        storeId,
        q: 'Listed',
        archived: true,
        offset: 0,
      });
      expect(titles(archivedPage.deals)).toEqual(['Listed C']);
      const deliveredPage = await deals.column(owner, {
        storeId,
        q: 'Listed',
        stageId: delivered.id,
      });
      expect(titles(deliveredPage.deals)).toEqual(['Listed A']);
    });
  });

  describe('by month', () => {
    const titles = (rows: { title: string }[]) => rows.map((r) => r.title);
    const thisMonth = today.slice(0, 7);
    // The month before this one, from the day before this month began.
    const lastMonth = addDays(`${thisMonth}-01`, -1).slice(0, 7);
    const board = (extra: Record<string, unknown> = {}): Promise<any> =>
      deals.board(owner, { storeId, q: 'Monthly', ...extra });

    beforeAll(async () => {
      for (const title of [
        'Monthly new',
        'Monthly won',
        'Monthly carried over',
        'Monthly won last month',
      ]) {
        await newDeal(owner, { title });
      }
      const id = async (title: string) =>
        (await pool.query(`SELECT id FROM deals WHERE title = $1`, [title]))
          .rows[0].id as string;
      await moves.move(owner, await id('Monthly won'), {
        stageId: stageIds['Delivered'],
      });
      await moves.move(owner, await id('Monthly won last month'), {
        stageId: stageIds['Delivered'],
      });
      // Two of them came in last month.
      await pool.query(
        `UPDATE deals SET created_at = $2 WHERE title = ANY($1)`,
        [
          ['Monthly carried over', 'Monthly won last month'],
          new Date(lagosMonthStart(lastMonth).getTime() + 86_400_000),
        ],
      );
    });

    it('shows the deals opened in the month, in every column', async () => {
      const b = await board({ month: thisMonth });
      expect(b.month).toBe(thisMonth);
      expect(b.stages.flatMap((s: any) => titles(s.deals))).toEqual([
        'Monthly new',
      ]);
      expect(b.closedStages.flatMap((s: any) => titles(s.deals))).toEqual([
        'Monthly won',
      ]);
      // Last month's deal still open, left out here.
      expect(b.otherMonthsOpen).toBe(1);
      expect(b.summary).toMatchObject({
        openedCount: 2,
        openCount: 1,
        wonThisMonthCount: 1,
      });
    });

    it("counts a month's deals won whenever they were won", async () => {
      const b = await board({ month: lastMonth });
      expect(b.stages.flatMap((s: any) => titles(s.deals))).toEqual([
        'Monthly carried over',
      ]);
      // Won this month, opened last month: last month's figures.
      expect(b.summary).toMatchObject({
        openedCount: 2,
        wonThisMonthCount: 1,
      });
      expect(b.otherMonthsOpen).toBe(1);
    });

    it('applies to the list and to each column page', async () => {
      const listed = await deals.list(owner, {
        storeId,
        q: 'Monthly',
        month: lastMonth,
      });
      expect(titles(listed.deals)).toEqual(['Monthly carried over']);

      const b = await board({ month: thisMonth });
      const column = b.stages.find((s: any) => s.deals.length);
      const page = await deals.column(owner, {
        storeId,
        q: 'Monthly',
        month: thisMonth,
        stageId: column.id,
      });
      expect(titles(page.deals)).toEqual(['Monthly new']);
    });

    it('shows every deal without a month', async () => {
      const b = await board();
      expect(b.month).toBeNull();
      expect(b.otherMonthsOpen).toBe(0);
      expect(b.summary.openedCount).toBeNull();
      expect(b.stages.flatMap((s: any) => titles(s.deals)).sort()).toEqual([
        'Monthly carried over',
        'Monthly new',
      ]);
      // Without a month, "won" is this calendar month's, both included.
      expect(b.summary.wonThisMonthCount).toBe(2);
    });

    it('adds a deal to an earlier month', async () => {
      const day = `${lastMonth}-28`;
      const created = await newDeal(owner, {
        title: 'Monthly added late',
        openedOn: day,
        nextFollowUpOn: addDays(today, 1),
      });
      const b = await board({ month: lastMonth });
      expect(b.stages.flatMap((s: any) => titles(s.deals)).sort()).toEqual([
        'Monthly added late',
        'Monthly carried over',
      ]);
      const { rows } = await pool.query(
        `SELECT to_char(d.created_at AT TIME ZONE 'Africa/Lagos', 'YYYY-MM-DD') AS opened,
                to_char(a.occurred_at AT TIME ZONE 'Africa/Lagos', 'YYYY-MM-DD') AS logged
         FROM deals d JOIN deal_activities a ON a.deal_id = d.id AND a.type = 'created'
         WHERE d.id = $1`,
        [created.deal.id],
      );
      expect(rows[0]).toEqual({ opened: day, logged: day });
      // Its first follow-up is still from today.
      expect(
        (await nextFollowUp(created.deal.id)).next_follow_up_at?.toISOString(),
      ).toBe(dayStart(addDays(today, 1)));
    });

    it('refuses a deal opened on a later day', async () => {
      await expect(
        newDeal(owner, {
          title: 'Monthly from the future',
          openedOn: addDays(today, 1),
        }),
      ).rejects.toThrow("A deal can't be opened on a later day");
    });

    it('steps from December into January', () => {
      expect(nextMonth('2026-12')).toBe('2027-01');
      expect(nextMonth('2026-09')).toBe('2026-10');
    });
  });

  describe('stage settings', () => {
    it("won't archive a stage that still holds deals", async () => {
      await expect(
        pipeline.archiveStage(owner, stageIds['Enquiry']),
      ).rejects.toThrow(BadRequestException);
    });

    it("won't archive the only lost stage", async () => {
      await expect(
        pipeline.archiveStage(owner, stageIds['Lost']),
      ).rejects.toThrow(BadRequestException);
    });

    it('adds an open stage inside the flow, before On hold', async () => {
      const stages = await pipeline.createStage(owner, {
        pipelineId,
        name: 'Samples sent',
        type: 'open',
        followUpDays: 5,
      });
      const names = stages.map((s) => s.name);
      expect(names.indexOf('Samples sent')).toBe(names.indexOf('On hold') - 1);
    });

    it('archives an empty stage', async () => {
      const stages = await pipeline.archiveStage(owner, stageIds['Deciding']);
      expect(stages.map((s) => s.name)).not.toContain('Deciding');
    });

    it('reorders only with the full list', async () => {
      const stages = await pipeline.listStages(companyId, pipelineId);
      await expect(
        pipeline.reorderStages(owner, pipelineId, [stages[0].id]),
      ).rejects.toThrow(BadRequestException);

      const flipped = [
        stages[1].id,
        stages[0].id,
        ...stages.slice(2).map((s) => s.id),
      ];
      const after = await pipeline.reorderStages(owner, pipelineId, flipped);
      expect(after[0].id).toBe(stages[1].id);
    });
  });

  describe('pipelines, and stages changed where you work', () => {
    let hotels: string;
    let hotelStages: Record<string, string>;
    const names = (rows: { name: string }[]) => rows.map((r) => r.name);
    const stagesOf = async (id: string) =>
      Object.fromEntries(
        (await pipeline.listStages(companyId, id)).map((s) => [s.name, s.id]),
      );

    it('adds a pipeline from any template, under a name of its own', async () => {
      const p: any = await pipeline.createPipeline(owner, {
        storeId,
        name: 'Hotels and corporate',
        templateKey: 'hotel_supplies',
      });
      hotels = p.pipelineId;
      expect(names(p.pipelines)).toEqual(['Sales', 'Hotels and corporate']);
      expect(names(p.stages)).toEqual([
        'Enquiry',
        'Needs assessed',
        'Samples sent',
        'Quote sent',
        'Awaiting approval',
        'Confirmed',
        'On hold',
        'Delivered',
        'Lost',
      ]);
      hotelStages = await stagesOf(hotels);

      await expect(
        pipeline.createPipeline(owner, {
          storeId,
          name: 'hotels AND corporate',
          templateKey: 'general',
        }),
      ).rejects.toThrow(BadRequestException);
      // The first-open picker only makes the first.
      await expect(
        pipeline.setupFromTemplate(owner, storeId, 'general'),
      ).rejects.toThrow(ConflictException);
    });

    it("copies a pipeline's stages without its deals", async () => {
      const p: any = await pipeline.createPipeline(owner, {
        storeId,
        name: 'Copy of Sales',
        copyFromPipelineId: pipelineId,
      });
      const source = await pipeline.listStages(companyId, pipelineId);
      expect(names(p.stages)).toEqual(names(source));
      expect(p.stages.every((s: any) => s.dealCount === 0)).toBe(true);
      const copy = p.pipelines.find((x: any) => x.name === 'Copy of Sales');
      expect(copy.liveDealCount).toBe(0);
    });

    it("keeps each pipeline's deals on its own board and list", async () => {
      const d = await newDeal(owner, {
        title: 'Linen for 40 rooms',
        pipelineId: hotels,
      });
      expect((await nextFollowUp(d.deal.id)).stage_id).toBe(
        hotelStages['Enquiry'],
      );

      const board: any = await deals.board(owner, {
        storeId,
        pipelineId: hotels,
      });
      expect(board.pipelineId).toBe(hotels);
      const ids = board.stages.flatMap((s: any) =>
        s.deals.map((x: any) => x.id),
      );
      expect(ids).toEqual([d.deal.id]);
      expect(board.summary.openCount).toBe(1);

      const first: any = await deals.board(owner, { storeId });
      expect(first.pipelineId).toBe(pipelineId);
      expect(
        first.stages.some((s: any) =>
          s.deals.some((x: any) => x.id === d.deal.id),
        ),
      ).toBe(false);

      const listed = await deals.list(owner, {
        storeId,
        pipelineId: hotels,
      });
      expect(listed.deals.map((x) => x.id)).toEqual([d.deal.id]);
    });

    it('moves a deal to another pipeline, and undoes it', async () => {
      const d = await newDeal(owner, { title: 'Bar stools' });
      const r = await moves.move(owner, d.deal.id, {
        stageId: hotelStages['Quote sent'],
      });
      let row = await pool.query(
        `SELECT pipeline_id, stage_id FROM deals WHERE id = $1`,
        [d.deal.id],
      );
      expect(row.rows[0]).toEqual({
        pipeline_id: hotels,
        stage_id: hotelStages['Quote sent'],
      });

      await moves.undoMove(owner, d.deal.id, r.moveId!);
      row = await pool.query(
        `SELECT pipeline_id, stage_id FROM deals WHERE id = $1`,
        [d.deal.id],
      );
      expect(row.rows[0].pipeline_id).toBe(pipelineId);
    });

    it('adds a stage right after another', async () => {
      const stages = await pipeline.createStage(owner, {
        pipelineId: hotels,
        name: 'Site visit',
        type: 'open',
        followUpDays: 2,
        afterStageId: hotelStages['Enquiry'],
      });
      expect(names(stages).slice(0, 3)).toEqual([
        'Enquiry',
        'Site visit',
        'Needs assessed',
      ]);
      hotelStages = await stagesOf(hotels);
    });

    it('removes a stage with deals by moving them first, keeping their follow-ups', async () => {
      const d = await newDeal(owner, {
        title: 'Room survey',
        pipelineId: hotels,
        stageId: hotelStages['Site visit'],
      });
      const before = await nextFollowUp(d.deal.id);

      await expect(
        pipeline.archiveStage(owner, hotelStages['Site visit']),
      ).rejects.toThrow(BadRequestException);
      // Not into won or lost: those need a close, not a tidy-up.
      await expect(
        pipeline.archiveStage(owner, hotelStages['Site visit'], {
          moveDealsTo: hotelStages['Delivered'],
        }),
      ).rejects.toThrow(BadRequestException);

      const stages = await pipeline.archiveStage(
        owner,
        hotelStages['Site visit'],
        { moveDealsTo: hotelStages['Needs assessed'] },
      );
      expect(names(stages)).not.toContain('Site visit');
      const after = await nextFollowUp(d.deal.id);
      expect(after.stage_id).toBe(hotelStages['Needs assessed']);
      expect(after.next_follow_up_at).toEqual(before.next_follow_up_at);

      const removed = await pipeline.listRemovedStages(owner, hotels);
      expect(removed.map((s) => [s.name, s.archivedBy])).toEqual([
        ['Site visit', 'Amaka'],
      ]);
    });

    it('restores a removed stage where it was, empty', async () => {
      const stages = await pipeline.restoreStage(
        owner,
        hotelStages['Site visit'],
      );
      expect(names(stages).slice(0, 3)).toEqual([
        'Enquiry',
        'Site visit',
        'Needs assessed',
      ]);
      expect(stages.find((s) => s.name === 'Site visit')!.dealCount).toBe(0);
      expect(await pipeline.listRemovedStages(owner, hotels)).toEqual([]);
    });

    it("changes template, keeping same-name stages and moving the rest's deals", async () => {
      const d = await newDeal(owner, {
        title: 'Sample towels',
        pipelineId: hotels,
        stageId: hotelStages['Samples sent'],
      });

      await expect(
        pipeline.applyTemplate(owner, hotels, {
          templateKey: 'home_furnishings',
        }),
      ).rejects.toThrow(BadRequestException);

      const p: any = await pipeline.applyTemplate(owner, hotels, {
        templateKey: 'home_furnishings',
        moves: [
          {
            fromStageId: hotelStages['Samples sent'],
            toStageName: 'Consultation',
          },
          {
            fromStageId: hotelStages['Needs assessed'],
            toStageName: 'Consultation',
          },
          {
            fromStageId: hotelStages['Site visit'],
            toStageName: 'Consultation',
          },
        ],
      });
      expect(names(p.stages)).toEqual([
        'Enquiry',
        'Consultation',
        'Quote sent',
        'Deciding',
        'Confirmed',
        'On hold',
        'Delivered',
        'Lost',
      ]);
      expect(p.templateKey).toBe('home_furnishings');
      const now = await stagesOf(hotels);
      // Same name, same stage: its deals never moved.
      expect(now['Enquiry']).toBe(hotelStages['Enquiry']);
      expect(now['Confirmed']).toBe(hotelStages['Confirmed']);
      expect((await nextFollowUp(d.deal.id)).stage_id).toBe(
        now['Consultation'],
      );

      const removed = names(await pipeline.listRemovedStages(owner, hotels));
      expect(removed.sort()).toEqual(
        [
          'Awaiting approval',
          'Needs assessed',
          'Samples sent',
          'Site visit',
        ].sort(),
      );
    });

    it('archives a pipeline only once its live deals are gone, and keeps one', async () => {
      await expect(pipeline.archivePipeline(owner, hotels)).rejects.toThrow(
        BadRequestException,
      );

      const p: any = await pipeline.getPipeline(owner, storeId);
      const copy = p.pipelines.find((x: any) => x.name === 'Copy of Sales');
      const after: any = await pipeline.archivePipeline(owner, copy.id);
      expect(names(after.pipelines)).toEqual(['Sales', 'Hotels and corporate']);

      await expect(
        pipeline.renamePipeline(owner, hotels, 'sales'),
      ).rejects.toThrow(BadRequestException);
      const renamed: any = await pipeline.renamePipeline(
        owner,
        hotels,
        'Hotels',
      );
      expect(names(renamed.pipelines)).toEqual(['Sales', 'Hotels']);
    });
  });
});
