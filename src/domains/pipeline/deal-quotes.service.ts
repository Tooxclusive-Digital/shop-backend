import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, isNull, ne, or, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  customers,
  dealActivities,
  dealProducts,
  deals,
  quoteRequests,
} from 'src/infrastructure/drizzle/schema';
import { User } from 'src/domains/iam/types/user.type';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { QuoteService } from 'src/domains/commerce/quote/quote.service';
import { DealAccessService, DealActor, TxOrDb } from './deal-access.service';
import { DealMovesService } from './deal-moves.service';
import { syncDealWithQuote } from './deal-value';
import { furthestMove, quoteProgress } from './deal-quote-progress';

export type DealQuoteInput = {
  /** Needed when the customer has no email on file: quotes go by email. */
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
  customerEmail: string;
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
 * products), or one of the customer's existing quotes added to it.
 * Either way the quote links back to the deal, so sending, converting and
 * payment move it along.
 */
@Injectable()
export class DealQuotesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly access: DealAccessService,
    private readonly quotes: QuoteService,
    private readonly moves: DealMovesService,
    private readonly auditService: AuditLogService,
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

    const [customer] = await this.db
      .select({
        displayName: customers.displayName,
        email: customers.billingEmail,
      })
      .from(customers)
      .where(eq(customers.id, deal.customerId))
      .limit(1)
      .execute();
    const email = input.customerEmail?.trim() || customer?.email?.trim();
    if (!email) {
      throw new BadRequestException(
        "Add the customer's email: quotes are sent by email",
      );
    }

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
