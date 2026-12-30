/**
 * Website leads, against a real database: storefront quote requests
 * opening deals in the store's website-leads pipeline, the setting that
 * picks the pipeline and owner, and what happens to someone who already
 * has a deal. Contact form messages open nothing (see WebsiteLeads).
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { AdminCustomersService } from 'src/domains/customers/admin-customers.service';
import { AutomationSettingsService } from 'src/domains/automations/automation-settings.service';
import { DealAccessService } from 'src/domains/pipeline/deal-access.service';
import { PipelineService } from 'src/domains/pipeline/pipeline.service';
import { DealsService } from 'src/domains/pipeline/deals.service';
import { DealProductsService } from 'src/domains/pipeline/deal-products.service';
import { WebsiteLeads } from 'src/domains/pipeline/website-leads.listener';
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

describe('website leads', () => {
  let pool: Pool;
  let pipeline: PipelineService;
  let deals: DealsService;
  let leads: WebsiteLeads;
  let pluginOn = true;

  const companyId = randomUUID();
  const storeId = randomUUID();
  const managerId = randomUUID();
  const repId = randomUUID();
  const manager = { id: managerId, companyId, permissions: MANAGER_PERMS };
  const today = lagosToday();
  let salesId: string;
  let hotelsId: string;

  beforeAll(async () => {
    pool = getPool();
    await cleanupTenants(pool);
    const db = drizzle(pool, { schema }) as any;

    const name = `${E2E_MARKER}-leads-${randomUUID().slice(0, 8)}`;
    await pool.query(
      `INSERT INTO companies (id, name, slug, is_active, industry)
       VALUES ($1, $2, $2, true, 'home')`,
      [companyId, name],
    );
    const role = randomUUID();
    await pool.query(
      `INSERT INTO company_roles (id, company_id, name, is_system)
       VALUES ($1, $2, 'sales', true)`,
      [role, companyId],
    );
    await pool.query(
      `INSERT INTO permissions (id, key) VALUES ($1, 'deals.read')
       ON CONFLICT (key) DO NOTHING`,
      [randomUUID()],
    );
    await pool.query(
      `INSERT INTO company_role_permissions (id, company_role_id, permission_id)
       SELECT gen_random_uuid(), $1, p.id FROM permissions p WHERE p.key = 'deals.read'`,
      [role],
    );
    for (const [id, first] of [
      [managerId, 'Funmi'],
      [repId, 'Tunde'],
    ]) {
      await pool.query(
        `INSERT INTO users (id, email, password, first_name, company_id, company_role_id, is_verified, is_active)
         VALUES ($1, $2, 'x', $3, $4, $5, true, true)`,
        [id, `${name}-${first}@example.test`, first, companyId, role],
      );
    }
    await pool.query(
      `INSERT INTO stores (id, company_id, name, slug, default_currency)
       VALUES ($1, $2, 'Ivory Lane', $3, 'NGN')`,
      [storeId, companyId, `${name}-a`],
    );
    for (const id of [managerId, repId]) {
      await pool.query(
        `INSERT INTO user_store_access (id, user_id, store_id)
         VALUES (gen_random_uuid(), $1, $2)`,
        [id, storeId],
      );
    }

    const audit = { logAction: jest.fn(async () => undefined) } as any;
    const cache = { bumpCompanyVersion: jest.fn(async () => 1) } as any;
    const customersService = {
      findOrCreateForGuestCheckout:
        AdminCustomersService.prototype.findOrCreateForGuestCheckout,
    } as any;

    const access = new DealAccessService(db);
    pipeline = new PipelineService(db, access, audit);
    deals = new DealsService(
      db,
      access,
      pipeline,
      customersService,
      new DealProductsService(db, access, audit),
      cache,
      audit,
      {
        handedOver: jest.fn(),
        addedToDeal: jest.fn(),
        followUpAssigned: jest.fn(),
      } as any,
    );
    leads = new WebsiteLeads(
      db,
      pipeline,
      deals,
      access,
      {
        isPluginEnabled: jest.fn(
          async (id: string) => pluginOn && id === companyId,
        ),
      } as any,
      cache,
      new AutomationSettingsService(db),
    );

    // General: New (follow up in 1 day), In discussion, Quote sent, ...
    salesId = (await pipeline.setupFromTemplate(manager, storeId, 'general'))
      .pipelineId!;
    hotelsId = (
      await pipeline.createPipeline(manager, {
        storeId,
        name: 'Hotels',
        templateKey: 'general',
      })
    ).pipelineId!;
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM companies WHERE id = $1`, [companyId]);
    await cleanupTenants(pool);
    await closePool();
  });

  let n = 0;
  /**
   * A storefront quote request with two priced lines (whole naira), saved
   * as the quote service saves it, then its event.
   */
  const quoteRequest = async (
    r: { name?: string; email?: string; note?: string | null } = {},
  ) => {
    const id = randomUUID();
    n++;
    await pool.query(
      `INSERT INTO quote_requests (id, company_id, store_id, customer_email, customer_name, customer_note, quote_number, total_minor, currency)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 150000, 'NGN')`,
      [
        id,
        companyId,
        storeId,
        r.email ?? `buyer${n}@example.test`,
        r.name ?? `Buyer ${n}`,
        r.note ?? null,
        `QT-${id.slice(0, 6)}`,
      ],
    );
    await pool.query(
      `INSERT INTO quote_request_items (id, quote_request_id, name_snapshot, variant_snapshot, quantity, position, unit_price_minor)
       VALUES (gen_random_uuid(), $1, 'Velvet sofa', 'Emerald', 1, 1, 100000),
              (gen_random_uuid(), $1, 'Side table', NULL, 2, 2, 25000)`,
      [id],
    );
    await leads.onQuoteRequested({ companyId, storeId, quoteId: id });
    return id;
  };

  const quoteRow = async (id: string) =>
    (
      await pool.query(
        `SELECT deal_id, customer_id FROM quote_requests WHERE id = $1`,
        [id],
      )
    ).rows[0] as { deal_id: string | null; customer_id: string | null };

  const dealRow = async (dealId: string) =>
    (
      await pool.query(
        `SELECT d.*, s.name AS stage_name, p.name AS pipeline_name
         FROM deals d
         JOIN pipeline_stages s ON s.id = d.stage_id
         JOIN pipelines p ON p.id = d.pipeline_id
         WHERE d.id = $1`,
        [dealId],
      )
    ).rows[0];

  const openFollowUps = async (dealId: string) =>
    (
      await pool.query(
        `SELECT body, assigned_to_user_id,
                to_char(due_at AT TIME ZONE 'Africa/Lagos', 'YYYY-MM-DD') AS day
         FROM deal_activities
         WHERE deal_id = $1 AND type = 'follow_up'
           AND done_at IS NULL AND cancelled_at IS NULL
         ORDER BY due_at`,
        [dealId],
      )
    ).rows;

  const setLeads = (pipelineId: string | null, ownerUserId: string | null) =>
    pipeline.setWebsiteLeads(manager, { storeId, pipelineId, ownerUserId });

  afterEach(async () => {
    pluginOn = true;
    await setLeads(salesId, null);
  });

  describe('the setting', () => {
    it("starts on, in the store's first pipeline, with nobody as owner", async () => {
      const p = await pipeline.getPipeline(manager, storeId);
      expect(p.websiteLeads).toEqual({
        pipelineId: salesId,
        ownerUserId: null,
      });
      expect(p.pipelines.map((x) => [x.name, x.websiteLeads])).toEqual([
        ['Sales', true],
        ['Hotels', false],
      ]);
    });

    it('moves to another pipeline, with an owner, and back off', async () => {
      expect(await setLeads(hotelsId, repId)).toEqual({
        pipelineId: hotelsId,
        ownerUserId: repId,
      });
      const { rows } = await pool.query(
        `SELECT name FROM pipelines WHERE store_id = $1 AND website_leads`,
        [storeId],
      );
      expect(rows.map((r) => r.name)).toEqual(['Hotels']);

      expect(await setLeads(null, null)).toEqual({
        pipelineId: null,
        ownerUserId: null,
      });
    });

    it('refuses an owner without a pipeline, or one who cannot work here', async () => {
      await expect(setLeads(null, repId)).rejects.toThrow(BadRequestException);
      await expect(setLeads(salesId, randomUUID())).rejects.toThrow(
        BadRequestException,
      );
      await expect(setLeads(randomUUID(), null)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('carries on in the first pipeline left when its pipeline is archived', async () => {
      const spare = (
        await pipeline.createPipeline(manager, {
          storeId,
          name: 'Spare',
          templateKey: 'general',
        })
      ).pipelineId!;
      await setLeads(spare, repId);
      await pipeline.archivePipeline(manager, spare);
      expect(
        (await pipeline.getPipeline(manager, storeId)).websiteLeads,
      ).toEqual({ pipelineId: salesId, ownerUserId: repId });
    });
  });

  describe('a quote request', () => {
    it('opens a deal with its lines and total, and a follow-up tomorrow', async () => {
      const quoteId = await quoteRequest({
        name: 'Chiamaka Obi',
        email: 'Chiamaka@Example.test',
        note: 'For a new flat',
      });
      const q = await quoteRow(quoteId);
      expect(q.deal_id).toBeTruthy();

      const deal = await dealRow(q.deal_id!);
      expect(deal).toMatchObject({
        title: 'Velvet sofa — Emerald and 1 more',
        source: 'website',
        stage_name: 'New',
        pipeline_name: 'Sales',
        owner_user_id: null,
        created_by_user_id: null,
        value_minor: '15000000',
        value_follows_products: true,
      });
      // The quote is now the deal customer's.
      expect(q.customer_id).toBe(deal.customer_id);
      expect(await openFollowUps(q.deal_id!)).toEqual([
        { body: null, assigned_to_user_id: null, day: addDays(today, 1) },
      ]);

      const { rows: lines } = await pool.query(
        `SELECT name, quantity, unit_price_minor FROM deal_products
         WHERE deal_id = $1 ORDER BY position`,
        [q.deal_id],
      );
      expect(lines).toEqual([
        {
          name: 'Velvet sofa — Emerald',
          quantity: 1,
          unit_price_minor: '10000000',
        },
        { name: 'Side table', quantity: 2, unit_price_minor: '2500000' },
      ]);

      const { rows: created } = await pool.query(
        `SELECT body, meta FROM deal_activities
         WHERE deal_id = $1 AND type = 'created'`,
        [q.deal_id],
      );
      expect(created[0].body).toBe('For a new flat');
      expect(created[0].meta).toMatchObject({ source: 'website', quoteId });

      const { rows: customer } = await pool.query(
        `SELECT display_name, billing_email FROM customers WHERE id = $1`,
        [deal.customer_id],
      );
      expect(customer[0]).toEqual({
        display_name: 'Chiamaka Obi',
        billing_email: 'chiamaka@example.test',
      });
    });

    it('opens one deal however often the event comes', async () => {
      const quoteId = await quoteRequest({ email: 'twice@example.test' });
      const dealId = (await quoteRow(quoteId)).deal_id;
      await leads.onQuoteRequested({ companyId, storeId, quoteId });
      const { rows } = await pool.query(
        `SELECT count(*)::int AS n FROM deals d
         JOIN customers c ON c.id = d.customer_id
         WHERE d.store_id = $1 AND c.billing_email = 'twice@example.test'`,
        [storeId],
      );
      expect(rows[0].n).toBe(1);
      expect((await quoteRow(quoteId)).deal_id).toBe(dealId);
    });

    /** A deal staff opened for someone, with no quote on it yet. */
    const staffDeal = async (email: string, followUpIn = 1) =>
      (
        await deals.create(manager, {
          storeId,
          customer: { name: 'Tobi Ade', email },
          title: 'Living room',
          ownerUserId: repId,
          nextFollowUpOn: addDays(today, followUpIn),
        })
      ).deal.id as string;

    it('joins the deal they already have, when it has no quote yet', async () => {
      const dealId = await staffDeal('tobi@example.test');
      const quoteId = await quoteRequest({
        email: 'tobi@example.test',
        note: 'And two lamps, please',
      });
      expect((await quoteRow(quoteId)).deal_id).toBe(dealId);

      const { rows } = await pool.query(
        `SELECT body, meta, created_by_user_id FROM deal_activities
         WHERE deal_id = $1 AND type = 'note'`,
        [dealId],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        body: 'And two lamps, please',
        meta: { source: 'website', quoteId },
        created_by_user_id: null,
      });
      // The deal follows its quote now.
      expect((await dealRow(dealId)).value_minor).toBe('15000000');
      // Already due tomorrow: no second follow-up.
      expect(await openFollowUps(dealId)).toHaveLength(1);
    });

    it('opens its own deal when theirs already has a quote', async () => {
      const first = await quoteRequest({ email: 'twodeals@example.test' });
      const second = await quoteRequest({ email: 'twodeals@example.test' });
      const a = (await quoteRow(first)).deal_id;
      const b = (await quoteRow(second)).deal_id;
      expect(a).toBeTruthy();
      expect(b).toBeTruthy();
      expect(b).not.toBe(a);
    });

    it('asks for a reply when their deal has nothing due soon', async () => {
      // Their next follow-up is ten days off.
      const dealId = await staffDeal('later@example.test', 10);
      await quoteRequest({ email: 'later@example.test' });
      expect((await openFollowUps(dealId))[0]).toEqual({
        body: 'Reply to their quote request',
        assigned_to_user_id: repId,
        day: addDays(today, 1),
      });
    });

    it("never changes an existing customer's details", async () => {
      const customerId = randomUUID();
      await pool.query(
        `INSERT INTO customers (id, company_id, store_id, display_name, first_name, billing_email, type)
         VALUES ($1, $2, $3, 'Ngozi Eze', 'Ngozi', 'ngozi@example.test', 'individual')`,
        [customerId, companyId, storeId],
      );
      const quoteId = await quoteRequest({
        name: 'N. Eze',
        email: 'ngozi@example.test',
      });

      expect(
        (await dealRow((await quoteRow(quoteId)).deal_id!)).customer_id,
      ).toBe(customerId);
      const { rows } = await pool.query(
        `SELECT display_name FROM customers WHERE id = $1`,
        [customerId],
      );
      expect(rows[0].display_name).toBe('Ngozi Eze');
    });

    it('goes to the pipeline and owner set', async () => {
      await setLeads(hotelsId, repId);
      const dealId = (await quoteRow(await quoteRequest())).deal_id!;
      expect(await dealRow(dealId)).toMatchObject({
        pipeline_name: 'Hotels',
        owner_user_id: repId,
      });
      expect((await openFollowUps(dealId))[0].assigned_to_user_id).toBe(repId);
    });

    it('goes to nobody when the owner can no longer work in the store', async () => {
      await setLeads(salesId, repId);
      await pool.query(
        `UPDATE user_store_access SET is_active = false
         WHERE user_id = $1 AND store_id = $2`,
        [repId, storeId],
      );
      try {
        const dealId = (await quoteRow(await quoteRequest())).deal_id!;
        expect((await dealRow(dealId)).owner_user_id).toBe(null);
      } finally {
        await pool.query(
          `UPDATE user_store_access SET is_active = true
           WHERE user_id = $1 AND store_id = $2`,
          [repId, storeId],
        );
      }
    });

    it('opens nothing when website leads are off', async () => {
      await setLeads(null, null);
      expect((await quoteRow(await quoteRequest())).deal_id).toBeNull();
    });

    it('opens nothing when Follow-ups is off', async () => {
      pluginOn = false;
      expect((await quoteRow(await quoteRequest())).deal_id).toBeNull();
    });

    it('leaves a quote started from a deal alone', async () => {
      const dealId = (await quoteRow(await quoteRequest())).deal_id;
      const quoteId = randomUUID();
      await pool.query(
        `INSERT INTO quote_requests (id, company_id, store_id, customer_email, quote_number, deal_id, currency)
         VALUES ($1, $2, $3, 'x@example.test', $4, $5, 'NGN')`,
        [quoteId, companyId, storeId, `QT-${quoteId.slice(0, 6)}`, dealId],
      );
      await leads.onQuoteRequested({ companyId, storeId, quoteId });
      expect((await quoteRow(quoteId)).deal_id).toBe(dealId);
      const { rows } = await pool.query(
        `SELECT count(*)::int AS n FROM deal_activities
         WHERE deal_id = $1 AND type = 'note'`,
        [dealId],
      );
      expect(rows[0].n).toBe(0);
    });
  });
});
