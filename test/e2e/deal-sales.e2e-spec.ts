/**
 * Deals connected to sales, against a real database: quotes linked to a
 * deal, the events that move it (quote sent, converted, deposit, invoice
 * paid), after-sale follow-ups on won, and the deal page's sales section.
 *
 * The quote service itself is stubbed where a quote is started from a
 * deal (its own tests cover it); quotes and invoices the triggers read
 * are real rows.
 */
import { BadRequestException } from '@nestjs/common';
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
import { DealProductsService } from 'src/domains/pipeline/deal-products.service';
import { DealQuotesService } from 'src/domains/pipeline/deal-quotes.service';
import { DealTriggers } from 'src/domains/pipeline/deal-triggers.listener';
import { QuoteService } from 'src/domains/commerce/quote/quote.service';
import { InvoiceTotalsService } from 'src/domains/finance/invoice/invoice-totals.service';
import { addDays, lagosToday } from 'src/domains/pipeline/follow-up-rules';
import { closePool, getPool } from './harness';
import { cleanupTenants, E2E_MARKER } from './fixtures';

const SALES_PERMS = [
  'deals.read',
  'deals.create',
  'deals.update',
  'quotes.create',
];

describe('deals connected to sales', () => {
  let pool: Pool;
  let deals: DealsService;
  let moves: DealMovesService;
  let triggers: DealTriggers;
  let pipeline: PipelineService;
  let quoteService: QuoteService;
  let products: DealProductsService;
  let dealQuotes: DealQuotesService;
  let pluginOn = true;
  const quotes = {
    create: jest.fn(async () => ({
      id: randomUUID(),
      quoteNumber: 'QT-000042',
    })),
    addCustomItem: jest.fn(async () => ({})),
  };

  const companyId = randomUUID();
  const storeId = randomUUID();
  const repId = randomUUID();
  const rep = { id: repId, companyId, permissions: SALES_PERMS };
  const today = lagosToday();
  let stageIds: Record<string, string>;

  // Invoices and orders restrict deleting their company, so they go
  // first, for this run and any earlier one that stopped half way.
  const clearMoney = async (p: Pool) => {
    for (const table of ['invoices', 'orders']) {
      await p.query(
        `DELETE FROM ${table} WHERE company_id IN
           (SELECT id FROM companies WHERE name LIKE $1)`,
        [`${E2E_MARKER}-sales-%`],
      );
    }
  };

  beforeAll(async () => {
    pool = getPool();
    await clearMoney(pool);
    await cleanupTenants(pool);
    const db = drizzle(pool, { schema }) as any;

    const name = `${E2E_MARKER}-sales-${randomUUID().slice(0, 8)}`;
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
    await pool.query(
      `INSERT INTO users (id, email, password, first_name, company_id, company_role_id, is_verified, is_active)
       VALUES ($1, $2, 'x', 'Funmi', $3, $4, true, true)`,
      [repId, `${name}-funmi@example.test`, companyId, role],
    );
    await pool.query(
      `INSERT INTO stores (id, company_id, name, slug, default_currency)
       VALUES ($1, $2, 'Ivory Lane', $3, 'NGN')`,
      [storeId, companyId, `${name}-a`],
    );
    await pool.query(
      `INSERT INTO user_store_access (id, user_id, store_id)
       VALUES (gen_random_uuid(), $1, $2)`,
      [repId, storeId],
    );

    const audit = { logAction: jest.fn(async () => undefined) } as any;
    const cache = { bumpCompanyVersion: jest.fn(async () => 1) } as any;
    const notifier = {
      addedToDeal: jest.fn(),
      handedOver: jest.fn(),
      followUpAssigned: jest.fn(),
    } as any;
    const customersService = {
      findOrCreateForGuestCheckout:
        AdminCustomersService.prototype.findOrCreateForGuestCheckout,
    } as any;

    const access = new DealAccessService(db);
    pipeline = new PipelineService(db, access, audit);
    products = new DealProductsService(db, access, audit);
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
    triggers = new DealTriggers(
      db,
      moves,
      {
        isPluginEnabled: jest.fn(
          async (id: string) => pluginOn && id === companyId,
        ),
      } as any,
      new AutomationSettingsService(db),
    );
    dealQuotes = new DealQuotesService(
      db,
      access,
      quotes as any,
      moves,
      audit,
      deals,
      pipeline,
      cache,
      // Automatic quote-to-deal linking checks the Follow-ups plugin.
      {
        isPluginEnabled: jest.fn(
          async (id: string) => pluginOn && id === companyId,
        ),
      } as any,
    );
    // The real quote maths (lines, VAT, totals); everything around it is
    // stubbed.
    quoteService = new QuoteService(
      db,
      cache,
      audit,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      new InvoiceTotalsService(),
      {} as any,
      { emit: jest.fn() } as any,
    );

    // Home furnishings: Quote sent carries quote_sent, Confirmed carries
    // deposit_paid, Delivered (won) has two after-sale follow-ups.
    const p = await pipeline.setupFromTemplate(
      { ...rep, permissions: [...SALES_PERMS, 'deals.settings'] },
      storeId,
      'home_furnishings',
    );
    stageIds = Object.fromEntries(p.stages.map((s) => [s.name, s.id]));
  });

  afterAll(async () => {
    await clearMoney(pool);
    await pool.query(`DELETE FROM companies WHERE id = $1`, [companyId]);
    await cleanupTenants(pool);
    await closePool();
  });

  let phone = 100;
  const newDeal = async (stage = 'Enquiry', email?: string) => {
    const created = await deals.create(rep, {
      storeId,
      title: 'Dining set and rug',
      valueMinor: 148_000_000,
      source: 'whatsapp',
      stageId: stageIds[stage],
      customer: {
        name: 'Adaeze Okafor',
        phone: `0803 456 7${phone++}`,
        ...(email ? { email } : {}),
      },
      nextFollowUpOn: addDays(today, 1),
    });
    return created.deal.id;
  };

  const stageOf = async (dealId: string) =>
    (
      await pool.query(
        `SELECT s.name FROM deals d JOIN pipeline_stages s ON s.id = d.stage_id
         WHERE d.id = $1`,
        [dealId],
      )
    ).rows[0].name as string;

  /** A quote row linked to the deal, as "New quote" would leave it. */
  const quoteFor = async (
    dealId: string,
    extra: { convertedOrderId?: string; totalMinor?: number } = {},
  ) => {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO quote_requests (id, company_id, store_id, customer_email, quote_number, deal_id, converted_order_id, total_minor, currency)
       VALUES ($1, $2, $3, 'adaeze@example.test', $4, $5, $6, $7, 'NGN')`,
      [
        id,
        companyId,
        storeId,
        `QT-${id.slice(0, 6)}`,
        dealId,
        extra.convertedOrderId ?? null,
        extra.totalMinor ?? 0,
      ],
    );
    return id;
  };

  describe('the events', () => {
    it('moves a deal to Quote sent when its quote goes out', async () => {
      const deal = await newDeal();
      const quoteId = await quoteFor(deal);
      await triggers.onQuoteSent({
        companyId,
        storeId,
        quoteId,
        channel: 'email',
      });
      expect(await stageOf(deal)).toBe('Quote sent');

      const { rows } = await pool.query(
        `SELECT created_by_user_id, meta FROM deal_activities
         WHERE deal_id = $1 AND type = 'stage_change'`,
        [deal],
      );
      expect(rows[0].created_by_user_id).toBeNull();
      expect(rows[0].meta).toMatchObject({
        trigger: 'quote_sent',
        source: { quoteId },
        toStageName: 'Quote sent',
      });
    });

    it('moves it once per event, even if the event comes again', async () => {
      const deal = await newDeal();
      const quoteId = await quoteFor(deal);
      const event = { companyId, storeId, quoteId, channel: 'email' as const };
      await triggers.onQuoteSent(event);
      // Someone moves it back by hand; the same event again leaves it.
      const { version } = (await deals.getDetail(rep, deal)).deal;
      await moves.move(rep, deal, {
        stageId: stageIds.Enquiry,
        version,
        nextFollowUpOn: addDays(today, 1),
      });
      await triggers.onQuoteSent(event);
      expect(await stageOf(deal)).toBe('Enquiry');
    });

    it('never moves a deal back', async () => {
      const deal = await newDeal('Deciding');
      await triggers.onQuoteSent({
        companyId,
        storeId,
        quoteId: await quoteFor(deal),
        channel: 'email',
      });
      expect(await stageOf(deal)).toBe('Deciding');
    });

    it('moves on the first payment to Confirmed, from on hold too', async () => {
      const orderId = randomUUID();
      const deal = await newDeal();
      await quoteFor(deal, { convertedOrderId: orderId });
      const { version } = (await deals.getDetail(rep, deal)).deal;
      await moves.move(rep, deal, {
        stageId: stageIds['On hold'],
        version,
        onHoldReason: 'price',
      });

      await triggers.onPayment({
        companyId,
        paymentId: randomUUID(),
        orderId,
        invoiceId: null,
      });
      expect(await stageOf(deal)).toBe('Confirmed');
    });

    it('finds the deal through the invoice of its order', async () => {
      const orderId = randomUUID();
      const invoiceId = randomUUID();
      const deal = await newDeal('Quote sent');
      await quoteFor(deal, { convertedOrderId: orderId });
      await pool.query(
        `INSERT INTO orders (id, order_number, company_id, store_id, status, channel, currency, subtotal, discount_total, tax_total, shipping_total, total)
         VALUES ($1, $2, $3, $4, 'pending_payment', 'manual', 'NGN', 0, 0, 0, 0, 0)`,
        [orderId, `ORD-${orderId.slice(0, 6)}`, companyId, storeId],
      );
      await pool.query(
        `INSERT INTO invoices (id, company_id, store_id, order_id, currency, status, type)
         VALUES ($1, $2, $3, $4, 'NGN', 'partially_paid', 'invoice')`,
        [invoiceId, companyId, storeId, orderId],
      );
      await triggers.onPayment({
        companyId,
        paymentId: randomUUID(),
        orderId: null,
        invoiceId,
      });
      expect(await stageOf(deal)).toBe('Confirmed');
    });

    it('moves on to the invoice-paid stage once the invoice is paid', async () => {
      // No template uses invoice_paid; a merchant can put it on a stage
      // (here, in place of Delivered's order_fulfilled, put back after).
      await pool.query(
        `UPDATE pipeline_stages SET trigger = 'invoice_paid' WHERE id = $1`,
        [stageIds.Delivered],
      );
      const invoiceId = randomUUID();
      const deal = await newDeal('Quote sent');
      const quoteId = await quoteFor(deal);
      await pool.query(
        `UPDATE quote_requests SET converted_invoice_id = $1 WHERE id = $2`,
        [invoiceId, quoteId],
      );
      await pool.query(
        `INSERT INTO invoices (id, company_id, store_id, currency, status, type, number)
         VALUES ($1, $2, $3, 'NGN', 'paid', 'invoice', 'INV-000101')`,
        [invoiceId, companyId, storeId],
      );
      await triggers.onPayment({
        companyId,
        paymentId: randomUUID(),
        orderId: null,
        invoiceId,
      });
      expect(await stageOf(deal)).toBe('Delivered');
      await pool.query(
        `UPDATE pipeline_stages SET trigger = 'order_fulfilled' WHERE id = $1`,
        [stageIds.Delivered],
      );
    });

    it('moves a deal to won when its order is fulfilled', async () => {
      const orderId = randomUUID();
      const deal = await newDeal('Confirmed');
      await quoteFor(deal, { convertedOrderId: orderId });
      await pool.query(
        `INSERT INTO orders (id, order_number, company_id, store_id, status, channel, currency, subtotal, discount_total, tax_total, shipping_total, total)
         VALUES ($1, 'ORD-000777', $2, $3, 'fulfilled', 'manual', 'NGN', 0, 0, 0, 0, 0)`,
        [orderId, companyId, storeId],
      );
      await triggers.onOrderFulfilled({ companyId, storeId, orderId });
      expect(await stageOf(deal)).toBe('Delivered');

      const { rows } = await pool.query(
        `SELECT meta FROM deal_activities
         WHERE deal_id = $1 AND type = 'stage_change'`,
        [deal],
      );
      expect(rows[0].meta).toMatchObject({
        trigger: 'order_fulfilled',
        source: { orderNumber: 'ORD-000777' },
      });
      // Won: the after-sale follow-ups are set.
      const { rows: after } = await pool.query(
        `SELECT body FROM deal_activities
         WHERE deal_id = $1 AND type = 'follow_up' AND done_at IS NULL
           AND cancelled_at IS NULL`,
        [deal],
      );
      expect(after.map((r) => r.body).sort()).toEqual([
        'Ask for a review',
        'Check in',
      ]);
    });

    it('leaves won and archived deals, and companies without Follow-ups', async () => {
      const archived = await newDeal();
      const quoteId = await quoteFor(archived);
      const { version } = (await deals.getDetail(rep, archived)).deal;
      await deals.archive(rep, archived, version);
      await triggers.onQuoteSent({
        companyId,
        storeId,
        quoteId,
        channel: 'email',
      });
      expect(await stageOf(archived)).toBe('Enquiry');

      const off = await newDeal();
      const offQuote = await quoteFor(off);
      pluginOn = false;
      await triggers.onQuoteSent({
        companyId,
        storeId,
        quoteId: offQuote,
        channel: 'email',
      });
      pluginOn = true;
      expect(await stageOf(off)).toBe('Enquiry');
    });

    it('never throws back into the code that sent the event', async () => {
      await expect(
        triggers.onQuoteSent({
          companyId,
          storeId,
          quoteId: 'not-a-uuid',
          channel: 'email',
        }),
      ).resolves.toBeUndefined();
    });
  });

  describe('triggers in settings', () => {
    const settings = {
      ...rep,
      permissions: [...SALES_PERMS, 'deals.settings'],
    };

    it('lets a won stage move deals in by itself, but not on hold', async () => {
      await pipeline.updateStage(settings, stageIds.Delivered, {
        trigger: 'order_fulfilled',
      });
      const { rows } = await pool.query(
        `SELECT trigger FROM pipeline_stages WHERE id = $1`,
        [stageIds.Delivered],
      );
      expect(rows[0].trigger).toBe('order_fulfilled');
      await expect(
        pipeline.updateStage(settings, stageIds['On hold'], {
          trigger: 'deposit_paid',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe("the deal's value follows its quote", () => {
    const valueOf = async (dealId: string) =>
      Number(
        (
          await pool.query(`SELECT value_minor FROM deals WHERE id = $1`, [
            dealId,
          ])
        ).rows[0].value_minor,
      );

    it('takes the quote total, VAT and all, and falls back when it goes', async () => {
      // A deal valued from its products: one line at ₦1,000,000.
      const created = await deals.create(rep, {
        storeId,
        source: 'whatsapp',
        title: 'Lobby refit',
        customer: { name: 'Cedar Court Hotel', phone: '0803 456 7990' },
        nextFollowUpOn: addDays(today, 1),
      });
      const deal = created.deal.id;
      await pool.query(
        `INSERT INTO deal_products (id, company_id, deal_id, name, quantity, unit_price_minor, position)
         VALUES (gen_random_uuid(), $1, $2, 'Lobby sofa', 1, 100000000, 0)`,
        [companyId, deal],
      );
      await deals.update(rep, deal, {
        version: (await deals.getDetail(rep, deal)).deal.version,
        valueFollowsProducts: true,
      });
      expect(await valueOf(deal)).toBe(100_000_000);

      // A quote with no lines yet leaves the value alone.
      const quoteId = await quoteFor(deal);
      await quoteService.addCustomItem(companyId, quoteId, {
        name: 'Delivery',
        unitPrice: 0,
        quantity: 1,
      });
      expect(await valueOf(deal)).toBe(100_000_000);

      // Priced at ₦1,200,000 on the quote: the deal follows the quote.
      const { rows } = await pool.query(
        `SELECT id FROM quote_request_items WHERE quote_request_id = $1`,
        [quoteId],
      );
      await quoteService.updateItems(companyId, quoteId, [
        { itemId: rows[0].id, unitPriceMinor: 1_200_000 },
      ]);
      expect(await valueOf(deal)).toBe(120_000_000);

      // VAT at 7.5% on the line: the deal knows.
      const taxId = randomUUID();
      await pool.query(
        `INSERT INTO taxes (id, company_id, name, rate_bps) VALUES ($1, $2, 'VAT', 750)`,
        [taxId, companyId],
      );
      await quoteService.updateItems(companyId, quoteId, [
        { itemId: rows[0].id, taxId },
      ]);
      expect(await valueOf(deal)).toBe(129_000_000);
      const detail = await deals.getDetail(rep, deal);
      expect(detail.deal.valueQuote).toMatchObject({
        id: quoteId,
        totalMinor: 129_000_000,
        taxMinor: 9_000_000,
      });

      // The deal's products are the quote's lines now.
      const lines = async () =>
        (
          await pool.query(
            `SELECT name, quantity, unit_price_minor::bigint AS price
             FROM deal_products WHERE deal_id = $1 ORDER BY position`,
            [deal],
          )
        ).rows.map((r) => ({ ...r, price: Number(r.price) }));
      expect(await lines()).toEqual([
        { name: 'Delivery', quantity: 1, price: 120_000_000 },
      ]);

      // Three on the quote: three on the deal, and the value with them.
      await quoteService.updateItems(companyId, quoteId, [
        { itemId: rows[0].id, quantity: 3 },
      ]);
      expect(await lines()).toEqual([
        { name: 'Delivery', quantity: 3, price: 120_000_000 },
      ]);
      expect(await valueOf(deal)).toBe(387_000_000);

      // While the quote is current, the deal's products are its lines:
      // edited on the quote, not on the deal.
      const { version } = (await deals.getDetail(rep, deal)).deal;
      await expect(
        products.replace(rep, deal, {
          version,
          items: [{ name: 'Something else', quantity: 1, unitPriceMinor: 1 }],
        }),
      ).rejects.toThrow(BadRequestException);

      // The quote deleted: the lines stay, and the value is theirs.
      await quoteService.remove(companyId, quoteId);
      expect(await lines()).toEqual([
        { name: 'Delivery', quantity: 3, price: 120_000_000 },
      ]);
      expect(await valueOf(deal)).toBe(360_000_000);
    });

    it('leaves a typed value alone', async () => {
      const deal = await newDeal();
      const quoteId = await quoteFor(deal);
      await quoteService.addCustomItem(companyId, quoteId, {
        name: 'Dining set',
        unitPrice: 2_000_000,
        quantity: 1,
      });
      expect(await valueOf(deal)).toBe(148_000_000);
    });
  });

  describe('won', () => {
    it('sets the after-sale follow-ups, and Undo takes them away', async () => {
      const deal = await newDeal('Confirmed');
      const { version } = (await deals.getDetail(rep, deal)).deal;
      const moved = await moves.move(rep, deal, {
        stageId: stageIds.Delivered,
        version,
      });

      const open = async () =>
        (
          await pool.query(
            `SELECT body, (due_at AT TIME ZONE 'Africa/Lagos')::date::text AS day
             FROM deal_activities
             WHERE deal_id = $1 AND type = 'follow_up'
               AND done_at IS NULL AND cancelled_at IS NULL
             ORDER BY due_at`,
            [deal],
          )
        ).rows;
      expect(await open()).toEqual([
        { body: 'Ask for a review', day: addDays(today, 14) },
        { body: 'Check in', day: addDays(today, 60) },
      ]);

      await moves.undoMove(rep, deal, moved.moveId!);
      expect(await stageOf(deal)).toBe('Confirmed');
      expect((await open()).map((f) => f.body)).not.toContain(
        'Ask for a review',
      );
    });
  });

  describe('quotes from a deal', () => {
    it("starts one with the deal's customer and products, linked to it", async () => {
      const deal = await newDeal('Enquiry', 'adaeze@example.test');
      await pool.query(
        `INSERT INTO deal_products (id, company_id, deal_id, name, quantity, unit_price_minor, position)
         VALUES (gen_random_uuid(), $1, $2, 'Delivery and fitting', 1, 4500000, 0)`,
        [companyId, deal],
      );
      const created = await dealQuotes.create(rep, deal, {});
      expect(quotes.create).toHaveBeenCalledWith(
        companyId,
        expect.objectContaining({
          storeId,
          customerEmail: 'adaeze@example.test',
          customerName: 'Adaeze Okafor',
          dealId: deal,
          items: [],
        }),
        undefined,
        undefined,
      );
      // Written-in lines go across in whole naira.
      expect(quotes.addCustomItem).toHaveBeenCalledWith(
        companyId,
        created.quoteId,
        { name: 'Delivery and fitting', unitPrice: 45000, quantity: 1 },
        undefined,
        undefined,
      );
    });

    it('asks for an email when the customer has none', async () => {
      const deal = await newDeal();
      await expect(dealQuotes.create(rep, deal, {})).rejects.toThrow(
        BadRequestException,
      );
    });

    it("shows the deal's quotes on its page, in kobo", async () => {
      const deal = await newDeal();
      await quoteFor(deal, { totalMinor: 1_480_000 });
      const detail = await deals.getDetail(rep, deal);
      expect(detail.sales.quotes).toHaveLength(1);
      expect(detail.sales.quotes[0].totalMinor).toBe(148_000_000);
    });
  });

  describe('adding an existing quote', () => {
    const customerOf = async (dealId: string) =>
      (
        await pool.query(`SELECT customer_id FROM deals WHERE id = $1`, [
          dealId,
        ])
      ).rows[0].customer_id as string;

    /** A quote made on the Quotes page: priced, with two lines. */
    const existingQuote = async (
      q: {
        customerId?: string | null;
        email?: string;
        sentAt?: Date | null;
        orderId?: string | null;
        dealId?: string | null;
        status?: string;
        deleted?: boolean;
      } = {},
    ) => {
      const id = randomUUID();
      await pool.query(
        `INSERT INTO quote_requests (id, company_id, store_id, customer_id, customer_email, quote_number, status, total_minor, currency, sent_at, converted_order_id, deal_id, deleted_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 150000, 'NGN', $8, $9, $10, $11)`,
        [
          id,
          companyId,
          storeId,
          q.customerId ?? null,
          q.email ?? 'someone@example.test',
          `QT-${id.slice(0, 6)}`,
          q.status ?? 'new',
          q.sentAt ?? null,
          q.orderId ?? null,
          q.dealId ?? null,
          q.deleted ? new Date() : null,
        ],
      );
      await pool.query(
        `INSERT INTO quote_request_items (id, quote_request_id, name_snapshot, variant_snapshot, quantity, position, unit_price_minor)
         VALUES (gen_random_uuid(), $1, 'Velvet sofa', 'Emerald', 1, 1, 100000),
                (gen_random_uuid(), $1, 'Side table', NULL, 2, 2, 25000)`,
        [id],
      );
      return id;
    };

    it("lists the customer's quotes that aren't on a deal", async () => {
      const deal = await newDeal('Enquiry', 'kemi.attach@example.test');
      const customerId = await customerOf(deal);
      const theirs = await existingQuote({ customerId });
      // No customer linked, but sent to their email.
      const byEmail = await existingQuote({
        email: 'Kemi.Attach@example.test',
      });
      // Not offered: someone else's, on another deal, deleted, archived.
      await existingQuote({ email: 'other@example.test' });
      await existingQuote({ customerId, dealId: await newDeal() });
      await existingQuote({ customerId, deleted: true });
      await existingQuote({ customerId, status: 'archived' });

      const { quotes: offered } = await dealQuotes.attachable(rep, deal);
      expect(offered.map((q) => q.id).sort()).toEqual([theirs, byEmail].sort());
      expect(offered[0]).toMatchObject({
        totalMinor: 15_000_000,
        moveTo: null,
      });
    });

    it("brings in the quote's products and total, over a typed value", async () => {
      // Added with a typed value of ₦1,480,000 and no products.
      const deal = await newDeal('Enquiry', 'tobi.attach@example.test');
      const quoteId = await existingQuote({
        email: 'tobi.attach@example.test',
      });

      const r = await dealQuotes.attach(rep, deal, quoteId);
      expect(r).toEqual({ quoteId, movedTo: null });

      const { rows: q } = await pool.query(
        `SELECT deal_id, customer_id FROM quote_requests WHERE id = $1`,
        [quoteId],
      );
      expect(q[0].deal_id).toBe(deal);
      expect(q[0].customer_id).toBe(await customerOf(deal));

      const { rows: d } = await pool.query(
        `SELECT value_minor, value_follows_products FROM deals WHERE id = $1`,
        [deal],
      );
      expect(d[0]).toEqual({
        value_minor: '15000000',
        value_follows_products: true,
      });
      const { rows: lines } = await pool.query(
        `SELECT name, quantity, unit_price_minor FROM deal_products
         WHERE deal_id = $1 ORDER BY position`,
        [deal],
      );
      expect(lines).toEqual([
        {
          name: 'Velvet sofa — Emerald',
          quantity: 1,
          unit_price_minor: '10000000',
        },
        { name: 'Side table', quantity: 2, unit_price_minor: '2500000' },
      ]);

      const { rows: log } = await pool.query(
        `SELECT meta FROM deal_activities
         WHERE deal_id = $1 AND type = 'field_change'`,
        [deal],
      );
      expect(log[0].meta).toMatchObject({
        field: 'quote',
        quoteId,
        attached: true,
      });

      // A second click changes nothing.
      expect(await dealQuotes.attach(rep, deal, quoteId)).toEqual({
        quoteId,
        movedTo: null,
      });
    });

    it('catches up with a quote that was already sent', async () => {
      const deal = await newDeal('Enquiry');
      const quoteId = await existingQuote({
        customerId: await customerOf(deal),
        sentAt: new Date(),
      });
      const { quotes: offered } = await dealQuotes.attachable(rep, deal);
      expect(offered.find((q) => q.id === quoteId)?.moveTo).toBe('Quote sent');

      expect(await dealQuotes.attach(rep, deal, quoteId)).toEqual({
        quoteId,
        movedTo: 'Quote sent',
      });
      expect(await stageOf(deal)).toBe('Quote sent');
    });

    it('catches up to the furthest stage a paid quote has reached', async () => {
      const deal = await newDeal('Enquiry');
      const orderId = randomUUID();
      await pool.query(
        `INSERT INTO orders (id, order_number, company_id, store_id, status, channel, currency, subtotal, discount_total, tax_total, shipping_total, total)
         VALUES ($1, $2, $3, $4, 'pending_payment', 'manual', 'NGN', 0, 0, 0, 0, 0)`,
        [orderId, `ORD-${orderId.slice(0, 6)}`, companyId, storeId],
      );
      await pool.query(
        `INSERT INTO payments (id, company_id, order_id, method, currency, amount_minor, status)
         VALUES (gen_random_uuid(), $1, $2, 'bank_transfer', 'NGN', 50000000, 'succeeded')`,
        [companyId, orderId],
      );
      const quoteId = await existingQuote({
        customerId: await customerOf(deal),
        sentAt: new Date(),
        orderId,
      });

      // Sent, converted and deposit paid: Confirmed, in one move.
      expect((await dealQuotes.attach(rep, deal, quoteId)).movedTo).toBe(
        'Confirmed',
      );
      expect(await stageOf(deal)).toBe('Confirmed');
      const { rows } = await pool.query(
        `SELECT count(*)::int AS n FROM deal_activities
         WHERE deal_id = $1 AND type = 'stage_change'`,
        [deal],
      );
      expect(rows[0].n).toBe(1);
    });

    it('never moves a deal back to where the quote is', async () => {
      const deal = await newDeal('Deciding');
      const quoteId = await existingQuote({
        customerId: await customerOf(deal),
        sentAt: new Date(),
      });
      expect((await dealQuotes.attach(rep, deal, quoteId)).movedTo).toBe(null);
      expect(await stageOf(deal)).toBe('Deciding');
    });

    it("refuses another customer's quote, or one on another deal", async () => {
      const deal = await newDeal('Enquiry');
      const others = await existingQuote({ email: 'other@example.test' });
      await expect(dealQuotes.attach(rep, deal, others)).rejects.toThrow(
        'That quote is for another customer',
      );
      const taken = await existingQuote({
        customerId: await customerOf(deal),
        dealId: await newDeal(),
      });
      await expect(dealQuotes.attach(rep, deal, taken)).rejects.toThrow(
        'That quote is already on another deal',
      );
    });

    it('takes no second quote on a deal that has one', async () => {
      const deal = await newDeal('Enquiry', 'onequote@example.test');
      const customerId = await customerOf(deal);
      const first = await existingQuote({ customerId });
      await dealQuotes.attach(rep, deal, first);
      const second = await existingQuote({ customerId });

      // Nothing offered, and every way in refused.
      expect((await dealQuotes.attachable(rep, deal)).quotes).toEqual([]);
      await expect(dealQuotes.attach(rep, deal, second)).rejects.toThrow(
        'This deal already has',
      );
      await expect(
        dealQuotes.create(rep, deal, { customerEmail: 'x@example.test' }),
      ).rejects.toThrow('This deal already has');
      // From the second quote's page, the deal isn't offered.
      expect(
        (await dealQuotes.dealOptions(rep, second)).deals.map((d) => d.id),
      ).not.toContain(deal);

      // Its quote archived, the deal can take another.
      await pool.query(
        `UPDATE quote_requests SET status = 'archived' WHERE id = $1`,
        [first],
      );
      expect((await dealQuotes.attach(rep, deal, second)).quoteId).toBe(second);
    });

    describe("from the quote's page", () => {
      it("offers the customer's live deals and a new deal, with where each would move", async () => {
        const live = await newDeal('Enquiry', 'opts@example.test');
        const customerId = await customerOf(live);
        const later = (
          await deals.create(rep, {
            storeId,
            customerId,
            title: 'Second room',
            stageId: stageIds['Deciding'],
            nextFollowUpOn: addDays(today, 1),
          })
        ).deal.id;
        const won = (
          await deals.create(rep, {
            storeId,
            customerId,
            title: 'Bought already',
            nextFollowUpOn: addDays(today, 1),
          })
        ).deal.id;
        await moves.move(rep, won, { stageId: stageIds['Delivered'] });
        const quoteId = await existingQuote({ customerId, sentAt: new Date() });

        const options = await dealQuotes.dealOptions(rep, quoteId);
        expect(options.dealId).toBeNull();
        // Live deals only, newest touched first; the won one isn't offered.
        expect(options.deals.map((d) => [d.id, d.moveTo])).toEqual([
          [later, null],
          [live, 'Quote sent'],
        ]);
        expect(options.pipelines[0].moveTo).toBe('Quote sent');
      });

      it('opens a new deal from the quote, with its products and total', async () => {
        const quoteId = await existingQuote({
          email: 'newfromquote@example.test',
          sentAt: new Date(),
        });
        const r = await dealQuotes.newDealFromQuote(rep, quoteId, {});
        expect(r.movedTo).toBe('Quote sent');

        const { rows: d } = await pool.query(
          `SELECT d.title, d.owner_user_id, d.source, d.value_minor, c.billing_email
           FROM deals d JOIN customers c ON c.id = d.customer_id
           WHERE d.id = $1`,
          [r.dealId],
        );
        expect(d[0]).toEqual({
          title: 'Velvet sofa — Emerald and 1 more',
          owner_user_id: repId,
          source: 'website',
          value_minor: '15000000',
          billing_email: 'newfromquote@example.test',
        });
        expect(await stageOf(r.dealId)).toBe('Quote sent');
        expect(
          (
            await pool.query(
              `SELECT deal_id FROM quote_requests WHERE id = $1`,
              [quoteId],
            )
          ).rows[0].deal_id,
        ).toBe(r.dealId);

        // Already on a deal now: nothing more to offer or open.
        expect((await dealQuotes.dealOptions(rep, quoteId)).dealId).toBe(
          r.dealId,
        );
        await expect(
          dealQuotes.newDealFromQuote(rep, quoteId, {}),
        ).rejects.toThrow('That quote is already on a deal');
      });
    });
  });
});
