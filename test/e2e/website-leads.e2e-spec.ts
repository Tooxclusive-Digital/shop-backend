/**
 * Website leads, against a real database: storefront enquiries and quote
 * requests opening deals in the store's website-leads pipeline, the
 * setting that picks the pipeline and owner, and what happens to someone
 * who already has a deal.
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from 'src/infrastructure/drizzle/schema';
import { AdminCustomersService } from 'src/domains/customers/admin-customers.service';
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
      {} as any,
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
  /** A storefront contact message, saved as the mail service saves it. */
  const enquiry = async (
    m: {
      name?: string | null;
      email?: string;
      phone?: string | null;
      subject?: string | null;
      company?: string | null;
      message?: string;
    } = {},
  ) => {
    const id = randomUUID();
    n++;
    await pool.query(
      `INSERT INTO contact_messages (id, company_id, store_id, name, email, phone, subject, company, message)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id,
        companyId,
        storeId,
        m.name === undefined ? `Visitor ${n}` : m.name,
        m.email ?? `visitor${n}@example.test`,
        m.phone === undefined ? null : m.phone,
        m.subject === undefined ? null : m.subject,
        m.company ?? null,
        m.message ?? 'Do you deliver to Lekki?',
      ],
    );
    return id;
  };

  const receive = (contactMessageId: string) =>
    leads.onEnquiry({ companyId, storeId, contactMessageId });

  const dealOfMessage = async (id: string) =>
    (
      await pool.query(`SELECT deal_id FROM contact_messages WHERE id = $1`, [
        id,
      ])
    ).rows[0].deal_id as string | null;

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

  describe('an enquiry', () => {
    it('opens a deal at the first stage with a follow-up tomorrow', async () => {
      const id = await enquiry({
        name: 'Chiamaka Obi',
        email: 'Chiamaka@Example.test',
        phone: '0803 111 2001',
        subject: 'Dining chairs for a restaurant',
        company: 'Obi Kitchens',
        message: 'We need 40 chairs by December.',
      });
      await receive(id);

      const dealId = await dealOfMessage(id);
      expect(dealId).toBeTruthy();
      const deal = await dealRow(dealId!);
      expect(deal).toMatchObject({
        title: 'Dining chairs for a restaurant',
        source: 'website',
        stage_name: 'New',
        pipeline_name: 'Sales',
        owner_user_id: null,
        created_by_user_id: null,
      });
      expect(await openFollowUps(dealId!)).toEqual([
        { body: null, assigned_to_user_id: null, day: addDays(today, 1) },
      ]);

      const { rows: created } = await pool.query(
        `SELECT body, meta FROM deal_activities
         WHERE deal_id = $1 AND type = 'created'`,
        [dealId],
      );
      expect(created[0].meta).toMatchObject({
        source: 'website',
        stageName: 'New',
        contactMessageId: id,
      });
      expect(created[0].body).toBe(
        'Company: Obi Kitchens\n\nWe need 40 chairs by December.',
      );

      const { rows: customer } = await pool.query(
        `SELECT display_name, billing_email, phone FROM customers WHERE id = $1`,
        [deal.customer_id],
      );
      expect(customer[0]).toEqual({
        display_name: 'Chiamaka Obi',
        billing_email: 'chiamaka@example.test',
        phone: '+2348031112001',
      });
    });

    it('opens one deal however often the event comes', async () => {
      const id = await enquiry({ phone: '0803 111 2002' });
      await receive(id);
      const dealId = await dealOfMessage(id);
      await receive(id);
      const { rows } = await pool.query(
        `SELECT count(*)::int AS n FROM deals d
         JOIN customers c ON c.id = d.customer_id
         WHERE d.store_id = $1 AND c.phone = '+2348031112002'`,
        [storeId],
      );
      expect(rows[0].n).toBe(1);
      expect(await dealOfMessage(id)).toBe(dealId);
    });

    it('adds a second message to the deal they already have', async () => {
      const first = await enquiry({ phone: '0803 111 2003' });
      await receive(first);
      const dealId = (await dealOfMessage(first))!;

      const second = await enquiry({
        phone: '0803 111 2003',
        subject: 'Chairs',
        message: 'Any update on the chairs?',
      });
      await receive(second);
      expect(await dealOfMessage(second)).toBe(dealId);

      const { rows } = await pool.query(
        `SELECT body, meta, created_by_user_id FROM deal_activities
         WHERE deal_id = $1 AND type = 'note'`,
        [dealId],
      );
      expect(rows).toEqual([
        {
          body: 'Subject: Chairs\n\nAny update on the chairs?',
          meta: { source: 'website', contactMessageId: second },
          created_by_user_id: null,
        },
      ]);
      // Already due tomorrow, from the first: no second follow-up.
      expect(await openFollowUps(dealId)).toHaveLength(1);
    });

    it('asks for a reply when their deal has nothing due soon', async () => {
      const first = await enquiry({ phone: '0803 111 2004' });
      await receive(first);
      const dealId = (await dealOfMessage(first))!;
      await pool.query(
        `UPDATE deal_activities SET due_at = due_at + interval '10 days'
         WHERE deal_id = $1 AND type = 'follow_up'`,
        [dealId],
      );
      await pool.query(`UPDATE deals SET owner_user_id = $2 WHERE id = $1`, [
        dealId,
        repId,
      ]);

      await receive(await enquiry({ phone: '0803 111 2004' }));
      expect((await openFollowUps(dealId))[0]).toEqual({
        body: 'Reply to their website enquiry',
        assigned_to_user_id: repId,
        day: addDays(today, 1),
      });
      const deal = await dealRow(dealId);
      expect(deal.next_follow_up_at.toISOString()).toBe(
        new Date(`${addDays(today, 1)}T00:00:00+01:00`).toISOString(),
      );
    });

    it("never changes an existing customer's details", async () => {
      const customerId = randomUUID();
      await pool.query(
        `INSERT INTO customers (id, company_id, store_id, display_name, first_name, billing_email, phone, type)
         VALUES ($1, $2, $3, 'Ngozi Eze', 'Ngozi', 'ngozi@old.test', '+2348031112005', 'individual')`,
        [customerId, companyId, storeId],
      );
      const id = await enquiry({
        name: 'N. Eze',
        email: 'ngozi@new.test',
        phone: '0803 111 2005',
      });
      await receive(id);

      expect((await dealRow((await dealOfMessage(id))!)).customer_id).toBe(
        customerId,
      );
      const { rows } = await pool.query(
        `SELECT display_name, billing_email FROM customers WHERE id = $1`,
        [customerId],
      );
      expect(rows[0]).toEqual({
        display_name: 'Ngozi Eze',
        billing_email: 'ngozi@old.test',
      });
    });

    it('still opens a deal when the phone number is mistyped', async () => {
      const id = await enquiry({
        name: 'Kelechi',
        email: 'kelechi@example.test',
        phone: '12',
      });
      await receive(id);
      const deal = await dealRow((await dealOfMessage(id))!);
      const { rows } = await pool.query(
        `SELECT billing_email, phone FROM customers WHERE id = $1`,
        [deal.customer_id],
      );
      expect(rows[0]).toEqual({
        billing_email: 'kelechi@example.test',
        phone: null,
      });
      expect(deal.title).toBe('Website enquiry');
    });

    it('goes to the pipeline and owner set', async () => {
      await setLeads(hotelsId, repId);
      const id = await enquiry();
      await receive(id);
      const dealId = (await dealOfMessage(id))!;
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
        const id = await enquiry();
        await receive(id);
        expect((await dealRow((await dealOfMessage(id))!)).owner_user_id).toBe(
          null,
        );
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
      const id = await enquiry();
      await receive(id);
      expect(await dealOfMessage(id)).toBeNull();
    });

    it('opens nothing when Follow-ups is off', async () => {
      pluginOn = false;
      const id = await enquiry();
      await receive(id);
      expect(await dealOfMessage(id)).toBeNull();
    });
  });

  describe('a quote request', () => {
    /** A storefront quote request with two priced lines (whole naira). */
    const quoteRequest = async (email: string, note: string | null = null) => {
      const id = randomUUID();
      await pool.query(
        `INSERT INTO quote_requests (id, company_id, store_id, customer_email, customer_name, customer_note, quote_number, total_minor, currency)
         VALUES ($1, $2, $3, $4, 'Bisi Ade', $5, $6, 150000, 'NGN')`,
        [id, companyId, storeId, email, note, `QT-${id.slice(0, 6)}`],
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
      ).rows[0];

    it("opens a deal with the quote's lines and total", async () => {
      const quoteId = await quoteRequest('bisi@example.test', 'For a new flat');
      const q = await quoteRow(quoteId);
      expect(q.deal_id).toBeTruthy();

      const deal = await dealRow(q.deal_id);
      expect(deal).toMatchObject({
        title: 'Velvet sofa — Emerald and 1 more',
        source: 'website',
        stage_name: 'New',
        value_minor: '15000000',
        value_follows_products: true,
      });
      // The quote is now the deal customer's.
      expect(q.customer_id).toBe(deal.customer_id);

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
    });

    it('joins the deal they already have', async () => {
      const first = await enquiry({ email: 'tobi@example.test' });
      await receive(first);
      const dealId = await dealOfMessage(first);

      const quoteId = await quoteRequest('tobi@example.test');
      expect((await quoteRow(quoteId)).deal_id).toBe(dealId);
      const { rows } = await pool.query(
        `SELECT meta FROM deal_activities WHERE deal_id = $1 AND type = 'note'`,
        [dealId],
      );
      expect(rows[0].meta).toMatchObject({ source: 'website', quoteId });
    });

    it('leaves a quote started from a deal alone', async () => {
      const first = await enquiry();
      await receive(first);
      const dealId = await dealOfMessage(first);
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
