import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { and, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  deals,
  invoices,
  orders,
  quoteRequests,
} from 'src/infrastructure/drizzle/schema';
import type { PipelineStageTrigger } from 'src/infrastructure/drizzle/schema/enum.schema';
import type { DomainEventPayloads } from 'src/infrastructure/events/domain-events';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import { AutomationSettingsService } from 'src/domains/automations/automation-settings.service';
import { DealMovesService } from './deal-moves.service';

type Linked = { dealId: string; quoteNumber: string | null };

/**
 * Moves deals along when the sale moves: a quote sent, a quote turned
 * into an order, the first payment, the invoice paid. Each deal goes to
 * the stage of its pipeline carrying that trigger, forward only (see
 * DealMovesService.moveByEvent).
 *
 * Events arrive after the quote or payment has committed. A failure here
 * is logged and never reaches the code that sent the quote or took the
 * payment; and only companies with Follow-ups on have deals moved.
 */
@Injectable()
export class DealTriggers {
  private readonly logger = new Logger(DealTriggers.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly moves: DealMovesService,
    private readonly companySettings: CompanySettingsService,
    private readonly automations: AutomationSettingsService,
  ) {}

  @OnEvent('quote.sent', { async: true })
  async onQuoteSent(e: DomainEventPayloads['quote.sent']) {
    await this.safely('quote.sent', async () => {
      const linked = await this.forQuote(e.companyId, e.quoteId);
      await this.advance(e.companyId, linked, 'quote_sent', e.quoteId, (l) => ({
        quoteId: e.quoteId,
        quoteNumber: l.quoteNumber,
      }));
    });
  }

  @OnEvent('quote.converted', { async: true })
  async onQuoteConverted(e: DomainEventPayloads['quote.converted']) {
    await this.safely('quote.converted', async () => {
      const linked = await this.forQuote(e.companyId, e.quoteId);
      await this.advance(
        e.companyId,
        linked,
        'quote_converted',
        e.quoteId,
        (l) => ({
          quoteId: e.quoteId,
          quoteNumber: l.quoteNumber,
          orderId: e.orderId,
        }),
      );
    });
  }

  @OnEvent('order.fulfilled', { async: true })
  async onOrderFulfilled(e: DomainEventPayloads['order.fulfilled']) {
    await this.safely('order.fulfilled', async () => {
      const linked = await this.forPayment(e.companyId, e.orderId, null);
      if (!linked.length) return;
      const [order] = await this.db
        .select({ orderNumber: orders.orderNumber })
        .from(orders)
        .where(and(eq(orders.companyId, e.companyId), eq(orders.id, e.orderId)))
        .limit(1)
        .execute();
      await this.advance(
        e.companyId,
        linked,
        'order_fulfilled',
        e.orderId,
        () => ({ orderId: e.orderId, orderNumber: order?.orderNumber ?? null }),
      );
    });
  }

  @OnEvent('payment.succeeded', { async: true })
  async onPayment(e: DomainEventPayloads['payment.succeeded']) {
    await this.safely('payment.succeeded', async () => {
      if (!e.orderId && !e.invoiceId) return;
      const linked = await this.forPayment(e.companyId, e.orderId, e.invoiceId);
      if (!linked.length) return;

      // The first payment is the deposit; later ones find the deal
      // already at or past that stage, so they don't move it.
      await this.advance(
        e.companyId,
        linked,
        'deposit_paid',
        e.paymentId,
        () => ({
          paymentId: e.paymentId,
        }),
      );

      // And when that payment cleared the invoice, the invoice-paid stage.
      const paid = await this.paidInvoice(e.companyId, e.orderId, e.invoiceId);
      if (paid) {
        await this.advance(
          e.companyId,
          linked,
          'invoice_paid',
          paid.id,
          () => ({
            invoiceId: paid.id,
            invoiceNumber: paid.number,
          }),
        );
      }
    });
  }

  private async advance(
    companyId: string,
    linked: Linked[],
    trigger: PipelineStageTrigger,
    sourceId: string,
    source: (l: Linked) => Record<string, unknown>,
  ) {
    if (!linked.length) return;
    if (
      !(await this.companySettings.isPluginEnabled(companyId, 'follow_ups'))
    ) {
      return;
    }
    for (const l of linked) {
      if (!(await this.movesDeals(l.dealId))) continue;
      await this.moves.moveByEvent({
        dealId: l.dealId,
        trigger,
        sourceId,
        source: source(l),
      });
    }
  }

  /** Whether the deal's store has "Keep deals up to date" on. */
  private async movesDeals(dealId: string): Promise<boolean> {
    const [deal] = await this.db
      .select({ storeId: deals.storeId })
      .from(deals)
      .where(eq(deals.id, dealId))
      .limit(1)
      .execute();
    if (!deal) return false;
    const { mode } = await this.automations.get(deal.storeId, 'deals');
    return mode !== 'off';
  }

  private async forQuote(
    companyId: string,
    quoteId: string,
  ): Promise<Linked[]> {
    return this.db
      .select({
        dealId: sql<string>`${quoteRequests.dealId}`,
        quoteNumber: quoteRequests.quoteNumber,
      })
      .from(quoteRequests)
      .where(
        and(
          eq(quoteRequests.companyId, companyId),
          eq(quoteRequests.id, quoteId),
          isNotNull(quoteRequests.dealId),
        ),
      )
      .execute();
  }

  /** Deals whose quote became this order or invoice. */
  private async forPayment(
    companyId: string,
    orderId: string | null,
    invoiceId: string | null,
  ): Promise<Linked[]> {
    const orderIds = [orderId].filter((id): id is string => !!id);
    if (invoiceId) {
      const [inv] = await this.db
        .select({ orderId: invoices.orderId })
        .from(invoices)
        .where(
          and(eq(invoices.companyId, companyId), eq(invoices.id, invoiceId)),
        )
        .limit(1)
        .execute();
      if (inv?.orderId) orderIds.push(inv.orderId);
    }
    const rows = await this.db
      .selectDistinct({
        dealId: sql<string>`${quoteRequests.dealId}`,
        quoteNumber: quoteRequests.quoteNumber,
      })
      .from(quoteRequests)
      .where(
        and(
          eq(quoteRequests.companyId, companyId),
          isNotNull(quoteRequests.dealId),
          isNull(quoteRequests.deletedAt),
          or(
            orderIds.length
              ? inArray(quoteRequests.convertedOrderId, orderIds)
              : undefined,
            invoiceId
              ? eq(quoteRequests.convertedInvoiceId, invoiceId)
              : undefined,
          ),
        ),
      )
      .execute();
    return rows;
  }

  /** The invoice this payment settled, if it's now paid in full. */
  private async paidInvoice(
    companyId: string,
    orderId: string | null,
    invoiceId: string | null,
  ) {
    const [row] = await this.db
      .select({ id: invoices.id, number: invoices.number })
      .from(invoices)
      .where(
        and(
          eq(invoices.companyId, companyId),
          eq(invoices.type, 'invoice'),
          eq(invoices.status, 'paid'),
          invoiceId
            ? eq(invoices.id, invoiceId)
            : and(eq(invoices.orderId, orderId!), eq(invoices.type, 'invoice')),
        ),
      )
      .limit(1)
      .execute();
    return row ?? null;
  }

  private async safely(event: string, fn: () => Promise<void>) {
    try {
      await fn();
    } catch (err: any) {
      this.logger.error(
        `[DealTriggers] ${event} failed: ${err?.message}`,
        err?.stack,
      );
    }
  }
}
