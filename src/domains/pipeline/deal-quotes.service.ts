import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  customers,
  dealActivities,
  dealProducts,
  deals,
  pipelineStages,
  quoteRequestItems,
  quoteRequests,
  users,
} from 'src/infrastructure/drizzle/schema';
import { User } from 'src/domains/iam/types/user.type';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { QuoteService } from 'src/domains/commerce/quote/quote.service';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import { DealAccessService, DealActor, TxOrDb } from './deal-access.service';
import { DealMovesService } from './deal-moves.service';
import { syncDealWithQuote } from './deal-value';
import { dealHasLiveQuote, liveQuoteOf, oneQuoteMessage } from './deal-sales';
import { furthestMove, quoteProgress } from './deal-quote-progress';
import { DealsService } from './deals.service';
import { PipelineService } from './pipeline.service';
import { titleFromLines } from './deal-products.service';
import { lineName } from './deal-line-name';
import { addDays, lagosToday } from './follow-up-rules';

export type DealQuoteInput = {
  /** Used over the customer's own email when given; neither is needed. */
  customerEmail?: string | null;
  customerName?: string | null;
  paymentTerms?: string | null;
  customerNote?: string | null;
};

const quoteFields = {
  id: quoteRequests.id,
  quoteNumber: quoteRequests.quoteNumber,
  storeId: quoteRequests.storeId,
  customerId: quoteRequests.customerId,
  customerEmail: quoteRequests.customerEmail,
  customerName: quoteRequests.customerName,
  meta: quoteRequests.meta,
  dealId: quoteRequests.dealId,
  status: quoteRequests.status,
  totalMinor: quoteRequests.totalMinor,
  currency: quoteRequests.currency,
  sentAt: quoteRequests.sentAt,
  createdAt: quoteRequests.createdAt,
  deletedAt: quoteRequests.deletedAt,
  convertedOrderId: quoteRequests.convertedOrderId,
  convertedInvoiceId: quoteRequests.convertedInvoiceId,
};

type QuoteRow = {
  id: string;
  quoteNumber: string | null;
  storeId: string;
  customerId: string | null;
  customerEmail: string | null;
  customerName: string | null;
  meta: Record<string, unknown> | null;
  dealId: string | null;
  status: string;
  totalMinor: number;
  currency: string | null;
  sentAt: Date | null;
  createdAt: Date;
  deletedAt: Date | null;
  convertedOrderId: string | null;
  convertedInvoiceId: string | null;
};

/**
 * Quotes on a deal: one started from it (the deal's customer and
 * products), or one of the customer's existing quotes added to it, from
 * the deal's page or from the quote's. Either way the quote links back to
 * the deal, so sending, converting and payment move it along.
 */
@Injectable()
export class DealQuotesService {
  private readonly logger = new Logger(DealQuotesService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly access: DealAccessService,
    private readonly quotes: QuoteService,
    private readonly moves: DealMovesService,
    private readonly auditService: AuditLogService,
    private readonly deals: DealsService,
    private readonly pipeline: PipelineService,
    private readonly cache: CacheService,
    private readonly companySettings: CompanySettingsService,
  ) {}

  async create(
    actor: DealActor,
    dealId: string,
    input: DealQuoteInput,
    user?: User,
    ip?: string,
  ) {
    const deal = await this.access.getVisibleDeal(actor, dealId);
    if (deal.archivedAt) {
      throw new BadRequestException('Restore this deal to quote for it');
    }
    const existing = await liveQuoteOf(this.db, deal.id);
    if (existing) throw new BadRequestException(oneQuoteMessage(existing));

    const [customer] = await this.db
      .select({
        displayName: customers.displayName,
        email: customers.billingEmail,
      })
      .from(customers)
      .where(eq(customers.id, deal.customerId))
      .limit(1)
      .execute();
    // Optional: a customer doesn't need an email.
    const email =
      input.customerEmail?.trim() || customer?.email?.trim() || null;

    const lines = (await this.db
      .select()
      .from(dealProducts)
      .where(eq(dealProducts.dealId, deal.id))
      .orderBy(dealProducts.position)
      .execute()) as (typeof dealProducts.$inferSelect)[];
    const catalogue = lines.filter((l) => l.variantId);
    const written = lines.filter((l) => !l.variantId);

    const quote = await this.quotes.create(
      actor.companyId,
      {
        storeId: deal.storeId,
        customerId: deal.customerId,
        customerEmail: email,
        customerName:
          input.customerName?.trim() || customer?.displayName || undefined,
        paymentTerms: input.paymentTerms?.trim() || undefined,
        customerNote: input.customerNote?.trim() || undefined,
        meta: { isAdmin: true },
        dealId: deal.id,
        // Catalogue lines at today's price, as any new quote prices them.
        items: catalogue.map((l) => ({
          productId: l.productId ?? undefined,
          variantId: l.variantId ?? undefined,
          name: l.name,
          quantity: l.quantity,
        })),
      },
      user,
      ip,
    );

    // Written-in lines at the price on the deal. Quote prices are whole
    // naira; the deal keeps kobo.
    for (const l of written) {
      await this.quotes.addCustomItem(
        actor.companyId,
        quote.id,
        {
          name: l.name,
          unitPrice: Math.round(Number(l.unitPriceMinor) / 100),
          quantity: l.quantity,
        },
        user,
        ip,
      );
    }

    await this.db
      .insert(dealActivities)
      .values({
        companyId: deal.companyId,
        dealId: deal.id,
        type: 'field_change',
        createdByUserId: actor.id,
        meta: {
          field: 'quote',
          quoteId: quote.id,
          quoteNumber: quote.quoteNumber,
        },
      })
      .execute();

    return { quoteId: quote.id as string };
  }

  /**
   * The customer's quotes from the deal's store that could be added to
   * it: not on a deal, not archived or deleted. A quote with no customer
   * linked counts when it went to the customer's email. Each says where
   * the deal would move to, for a quote that's already been sent, turned
   * into an order or paid.
   */
  async attachable(actor: DealActor, dealId: string) {
    const deal = await this.access.getVisibleDeal(actor, dealId);
    // A deal with its quote takes no other.
    if (await liveQuoteOf(this.db, deal.id)) return { quotes: [] };
    const rows = (await this.db
      .select(quoteFields)
      .from(quoteRequests)
      .where(
        and(
          eq(quoteRequests.companyId, deal.companyId),
          eq(quoteRequests.storeId, deal.storeId),
          isNull(quoteRequests.deletedAt),
          isNull(quoteRequests.dealId),
          ne(quoteRequests.status, 'archived'),
          await this.forCustomer(this.db, deal),
        ),
      )
      .orderBy(desc(quoteRequests.createdAt))
      .limit(50)
      .execute()) as QuoteRow[];

    const out: {
      id: string;
      quoteNumber: string | null;
      status: string;
      totalMinor: number;
      currency: string;
      sentAt: Date | null;
      createdAt: Date;
      moveTo: string | null;
    }[] = [];
    for (const q of rows) {
      const move = await furthestMove(
        this.db,
        deal,
        await quoteProgress(this.db, deal.companyId, q),
      );
      out.push({
        id: q.id,
        quoteNumber: q.quoteNumber,
        status: q.status,
        // Quotes keep whole naira; deals and the admin's money, kobo.
        totalMinor: Math.round(Number(q.totalMinor ?? 0) * 100),
        currency: q.currency ?? deal.currency,
        sentAt: q.sentAt,
        createdAt: q.createdAt,
        moveTo: move?.stage.name ?? null,
      });
    }
    return { quotes: out };
  }

  /**
   * Adds one of the customer's existing quotes to the deal. The deal
   * takes its products and its total (VAT, discount and shipping in),
   * as for any quote on it, even over a value typed in when the deal was
   * added: adding the quote says this is what the deal is worth. It
   * also catches up with how far the quote has got: one already sent,
   * converted or paid moves the deal forward, once, as those events
   * would have.
   */
  async attach(
    actor: DealActor,
    dealId: string,
    quoteId: string,
    user?: User,
    ip?: string,
  ) {
    const linked = await this.db.transaction(async (tx) => {
      const deal = await this.access.getVisibleDeal(actor, dealId, {
        tx,
        forUpdate: true,
      });
      if (deal.archivedAt) {
        throw new BadRequestException('Restore this deal to add to it');
      }
      const [quote] = (await tx
        .select(quoteFields)
        .from(quoteRequests)
        .where(
          and(
            eq(quoteRequests.id, quoteId),
            eq(quoteRequests.companyId, deal.companyId),
          ),
        )
        .for('update')
        .limit(1)
        .execute()) as QuoteRow[];
      if (!quote || quote.deletedAt) {
        throw new NotFoundException('Quote not found');
      }
      // Asked twice, as by a double click: already done.
      if (quote.dealId === deal.id) return null;
      // Under the deal's lock, so two at once can't both add one.
      const existing = await liveQuoteOf(tx, deal.id);
      if (existing) throw new BadRequestException(oneQuoteMessage(existing));
      if (quote.dealId) {
        throw new BadRequestException('That quote is already on another deal');
      }
      if (quote.storeId !== deal.storeId) {
        throw new BadRequestException('That quote is from another store');
      }
      const [mine] = await tx
        .select({ id: quoteRequests.id })
        .from(quoteRequests)
        .where(
          and(eq(quoteRequests.id, quote.id), await this.forCustomer(tx, deal)),
        )
        .limit(1)
        .execute();
      if (!mine) {
        throw new BadRequestException('That quote is for another customer');
      }

      await tx
        .update(quoteRequests)
        .set({
          dealId: deal.id,
          customerId: quote.customerId ?? deal.customerId,
          updatedAt: new Date(),
        })
        .where(eq(quoteRequests.id, quote.id))
        .execute();
      // The value follows the quote from now on, then the products and
      // value are brought in step with it.
      await tx
        .update(deals)
        .set({ valueFollowsProducts: true })
        .where(eq(deals.id, deal.id))
        .execute();
      await syncDealWithQuote(tx, deal.id);
      await tx
        .insert(dealActivities)
        .values({
          companyId: deal.companyId,
          dealId: deal.id,
          type: 'field_change',
          createdByUserId: actor.id,
          meta: {
            field: 'quote',
            quoteId: quote.id,
            quoteNumber: quote.quoteNumber,
            attached: true,
          },
        })
        .execute();
      await tx
        .update(deals)
        .set({ version: sql`${deals.version} + 1`, updatedAt: new Date() })
        .where(eq(deals.id, deal.id))
        .execute();
      return { deal, quote };
    });

    let movedTo: string | null = null;
    if (linked) {
      // Quote reads are cached per company version: without a bump the
      // quote's page would go on showing it on no deal.
      await this.cache.bumpCompanyVersion(linked.deal.companyId);
      // After the link has committed, as an event would arrive.
      const move = await furthestMove(
        this.db,
        linked.deal,
        await quoteProgress(this.db, linked.deal.companyId, linked.quote),
      );
      if (move) {
        const moved = await this.moves.moveByEvent({
          dealId,
          trigger: move.trigger,
          sourceId: move.sourceId,
          source: move.source,
        });
        if (moved) movedTo = move.stage.name;
      }

      if (user && ip) {
        await this.auditService.logAction({
          action: 'update',
          entity: 'deal',
          entityId: dealId,
          userId: user.id,
          ipAddress: ip,
          details:
            `Added quote ${linked.quote.quoteNumber ?? ''} to the deal`.replace(
              /\s+/g,
              ' ',
            ),
          changes: { companyId: actor.companyId, dealId, quoteId, movedTo },
        });
      }
    }
    return { quoteId, movedTo };
  }

  /**
   * From the quote's side: the customer's live deals it could join,
   * newest first, and the pipelines a new deal could open in. Each says
   * where the deal would move to, for a quote already further along.
   */
  async dealOptions(actor: DealActor, quoteId: string) {
    const quote = await this.quoteFor(actor, quoteId);
    if (quote.dealId) {
      return { quoteId, dealId: quote.dealId, deals: [], pipelines: [] };
    }
    const progress = await quoteProgress(this.db, actor.companyId, quote);

    const customerIds = await this.quoteCustomerIds(quote);
    const rows = customerIds.length
      ? ((await this.db
          .select({
            id: deals.id,
            title: deals.title,
            pipelineId: deals.pipelineId,
            stageId: deals.stageId,
            stageName: pipelineStages.name,
            valueMinor: deals.valueMinor,
            currency: deals.currency,
            ownerName: sql<
              string | null
            >`nullif(trim(concat_ws(' ', ${users.firstName}, ${users.lastName})), '')`,
          })
          .from(deals)
          .innerJoin(pipelineStages, eq(pipelineStages.id, deals.stageId))
          .leftJoin(users, eq(users.id, deals.ownerUserId))
          .where(
            and(
              this.access.scope(actor),
              eq(deals.storeId, quote.storeId),
              inArray(deals.customerId, customerIds),
              isNull(deals.archivedAt),
              inArray(pipelineStages.type, ['open', 'on_hold']),
              // Deals with their quote already take no other.
              sql`NOT ${dealHasLiveQuote}`,
            ),
          )
          .orderBy(desc(deals.updatedAt))
          .limit(20)
          .execute()) as {
          id: string;
          title: string;
          pipelineId: string;
          stageId: string;
          stageName: string;
          valueMinor: number;
          currency: string;
          ownerName: string | null;
        }[])
      : [];

    const options: {
      id: string;
      title: string;
      stageName: string;
      valueMinor: number;
      currency: string;
      ownerName: string | null;
      moveTo: string | null;
    }[] = [];
    for (const d of rows) {
      const move = await furthestMove(this.db, d, progress);
      options.push({
        id: d.id,
        title: d.title,
        stageName: d.stageName,
        valueMinor: Number(d.valueMinor),
        currency: d.currency,
        ownerName: d.ownerName,
        moveTo: move?.stage.name ?? null,
      });
    }

    // A new deal starts at the pipeline's first open stage.
    const pipelines: { id: string; name: string; moveTo: string | null }[] = [];
    for (const p of await this.pipeline.listPipelines(actor, quote.storeId)) {
      const stages = await this.pipeline.listStages(actor.companyId, p.id);
      const first = stages.find((s) => s.type === 'open');
      const move = first
        ? await furthestMove(
            this.db,
            { pipelineId: p.id, stageId: first.id },
            progress,
          )
        : null;
      pipelines.push({
        id: p.id,
        name: p.name,
        moveTo: move?.stage.name ?? null,
      });
    }
    return { quoteId, dealId: null, deals: options, pipelines };
  }

  /**
   * A new deal from a quote that isn't on one: the quote's customer (found
   * by email, or created, when the quote has none linked), at the first
   * stage of the pipeline picked, owned by the person asking unless they
   * pick someone. The quote is then added as from the deal's page, so
   * the deal takes its products and total and catches up with it.
   */
  async newDealFromQuote(
    actor: DealActor,
    quoteId: string,
    input: { pipelineId?: string | null; ownerUserId?: string | null },
    user?: User,
    ip?: string,
  ) {
    const quote = await this.quoteFor(actor, quoteId);
    if (quote.dealId) {
      throw new BadRequestException('That quote is already on a deal');
    }
    const pipeline = await this.pipeline.resolvePipeline(
      actor.companyId,
      quote.storeId,
      input.pipelineId ?? null,
    );
    if (!pipeline) {
      throw new BadRequestException('Set up the pipeline for this store first');
    }
    const stages = await this.pipeline.listStages(actor.companyId, pipeline.id);
    const first = stages.find((s) => s.type === 'open')!;

    const items = (await this.db
      .select({
        name: quoteRequestItems.nameSnapshot,
        variant: quoteRequestItems.variantSnapshot,
      })
      .from(quoteRequestItems)
      .where(
        and(
          eq(quoteRequestItems.quoteRequestId, quote.id),
          isNull(quoteRequestItems.deletedAt),
        ),
      )
      .orderBy(asc(quoteRequestItems.position))
      .execute()) as { name: string; variant: string | null }[];
    const title =
      titleFromLines(
        items.map((i) => ({ name: lineName(i.name, i.variant) })),
      ) ?? `Quote ${quote.quoteNumber ?? ''}`.trim();

    const created = await this.deals.create(
      actor,
      {
        storeId: quote.storeId,
        pipelineId: pipeline.id,
        stageId: first.id,
        ...(quote.customerId
          ? { customerId: quote.customerId }
          : {
              customer: {
                name:
                  quote.customerName?.trim() ||
                  quote.customerEmail ||
                  'Customer',
                email: quote.customerEmail,
              },
            }),
        title,
        // A storefront request came from the website; anything made in
        // the admin, from somewhere else.
        source: quote.meta?.isAdmin ? 'other' : 'website',
        ownerUserId: input.ownerUserId ?? actor.id,
        // A stage with no follow-up default would otherwise ask for a
        // date; nobody is asked here, so tomorrow.
        nextFollowUpOn:
          first.followUpDays === null && !first.followUpOnNeededBy
            ? addDays(lagosToday(), 1)
            : undefined,
      },
      user,
      ip,
    );
    const dealId = created.deal.id as string;
    const { movedTo } = await this.attach(actor, dealId, quote.id, user, ip);
    return { dealId, movedTo };
  }

  /**
   * A quote staff have just made (the Quotes page, the AI Assistant), put
   * on a deal so every quote shows in the pipeline (Tyler, 2026-11-30).
   * It joins the customer's open deal that has no quote yet, the most
   * recently touched one this person can see; otherwise it opens a new
   * deal at the first stage of the store's pipeline, owned by them. The
   * quote page's "Add to deal" and "New deal", done for them.
   *
   * Only with Follow-ups on, a pipeline set up, and someone who may add
   * and change deals. A quote with neither a customer nor an email is
   * left alone: a deal needs a customer, and a typed name alone would
   * make a new one every time. Anything that stops it leaves the quote
   * as it was, with no deal and still addable by hand, so the quote
   * itself never fails over it.
   */
  async connectNewQuote(
    actor: DealActor,
    quoteId: string,
    user?: User,
    ip?: string,
  ): Promise<{ dealId: string; opened: boolean } | null> {
    try {
      if (
        !actor.permissions.includes('deals.create') ||
        !actor.permissions.includes('deals.update')
      ) {
        return null;
      }
      if (
        !(await this.companySettings.isPluginEnabled(
          actor.companyId,
          'follow_ups',
        ))
      ) {
        return null;
      }
      const quote = await this.quoteFor(actor, quoteId);
      if (quote.dealId) return null;
      if (!quote.customerId && !quote.customerEmail?.trim()) return null;

      const options = await this.dealOptions(actor, quote.id);
      const open = options.deals[0];
      if (open) {
        await this.attach(actor, open.id, quote.id, user, ip);
        return { dealId: open.id, opened: false };
      }
      if (!options.pipelines.length) return null;
      const { dealId } = await this.newDealFromQuote(
        actor,
        quote.id,
        {},
        user,
        ip,
      );
      return { dealId, opened: true };
    } catch (err: any) {
      this.logger.warn(
        `[DealQuotes] quote ${quoteId} was not put on a deal: ${err?.message}`,
      );
      return null;
    }
  }

  /** A quote in a store this person works in, or 404. */
  private async quoteFor(actor: DealActor, quoteId: string) {
    const [quote] = (await this.db
      .select(quoteFields)
      .from(quoteRequests)
      .where(
        and(
          eq(quoteRequests.id, quoteId),
          eq(quoteRequests.companyId, actor.companyId),
        ),
      )
      .limit(1)
      .execute()) as QuoteRow[];
    if (!quote || quote.deletedAt) {
      throw new NotFoundException('Quote not found');
    }
    await this.access.assertStoreAccess(actor, quote.storeId);
    return quote;
  }

  /** The quote's customer, or with none linked, whoever has its email. */
  private async quoteCustomerIds(quote: QuoteRow): Promise<string[]> {
    if (quote.customerId) return [quote.customerId];
    const email = quote.customerEmail?.trim().toLowerCase();
    if (!email) return [];
    const rows = (await this.db
      .select({ id: customers.id })
      .from(customers)
      .where(
        and(
          eq(customers.storeId, quote.storeId),
          sql`lower(${customers.billingEmail}) = ${email}`,
        ),
      )
      .execute()) as { id: string }[];
    return rows.map((r) => r.id);
  }

  /** The deal customer's quotes: theirs, or sent to their email. */
  private async forCustomer(tx: TxOrDb, deal: { customerId: string }) {
    const [customer] = await tx
      .select({ email: customers.billingEmail })
      .from(customers)
      .where(eq(customers.id, deal.customerId))
      .limit(1)
      .execute();
    const email = customer?.email?.trim().toLowerCase();
    return or(
      eq(quoteRequests.customerId, deal.customerId),
      email
        ? and(
            isNull(quoteRequests.customerId),
            sql`lower(${quoteRequests.customerEmail}) = ${email}`,
          )
        : undefined,
    )!;
  }
}
