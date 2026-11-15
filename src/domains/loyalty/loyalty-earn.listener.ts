import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { and, eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { invoices, orders } from 'src/infrastructure/drizzle/schema';
import type { DomainEventPayloads } from 'src/infrastructure/events/domain-events';
import { LoyaltyService } from './loyalty.service';

/**
 * Loyalty points for every way an order gets paid.
 *
 * Points used to be credited only by recordOrderPayment (a payment on an
 * order with no invoice) and markPaid. Every other path skipped them: an
 * invoice payment (so every store with Invoicing on, which is every
 * Enterprise store, at the till and on the order page), a website bank
 * transfer when the shop confirms it, and website card payments. So most
 * customers earned nothing.
 *
 * Those paths all announce payment.succeeded once they've committed. This
 * credits the order's customer when that payment leaves the order fully
 * paid: the order marked paid, or its invoice paid. A deposit doesn't, and
 * the payment that clears the balance does. Crediting twice is harmless
 * (creditForOrder skips an order already credited, one at a time).
 * Till sales don't announce it; POSService credits those itself.
 */
@Injectable()
export class LoyaltyEarnListener {
  private readonly logger = new Logger(LoyaltyEarnListener.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly loyalty: LoyaltyService,
  ) {}

  @OnEvent('payment.succeeded', { async: true })
  async onPayment(e: DomainEventPayloads['payment.succeeded']) {
    try {
      const orderId = e.orderId ?? (await this.orderOfInvoice(e));
      if (!orderId) return;

      const [order] = await this.db
        .select({
          customerId: orders.customerId,
          total: orders.total,
          paidAt: orders.paidAt,
        })
        .from(orders)
        .where(and(eq(orders.companyId, e.companyId), eq(orders.id, orderId)))
        .limit(1)
        .execute();
      if (!order?.customerId) return;

      if (!order.paidAt && !(await this.invoicePaid(e.companyId, orderId))) {
        return;
      }

      await this.loyalty.creditForOrder(
        e.companyId,
        order.customerId,
        orderId,
        Number(order.total ?? 0),
      );
    } catch (err) {
      // Never let points get in the way of a payment.
      this.logger.error(
        `[Loyalty] crediting after payment ${e.paymentId} failed: ${(err as Error).message}`,
      );
    }
  }

  private async orderOfInvoice(
    e: DomainEventPayloads['payment.succeeded'],
  ): Promise<string | null> {
    if (!e.invoiceId) return null;
    const [row] = await this.db
      .select({ orderId: invoices.orderId })
      .from(invoices)
      .where(
        and(eq(invoices.companyId, e.companyId), eq(invoices.id, e.invoiceId)),
      )
      .limit(1)
      .execute();
    return row?.orderId ?? null;
  }

  private async invoicePaid(
    companyId: string,
    orderId: string,
  ): Promise<boolean> {
    const [row] = await this.db
      .select({ id: invoices.id })
      .from(invoices)
      .where(
        and(
          eq(invoices.companyId, companyId),
          eq(invoices.orderId, orderId),
          eq(invoices.type, 'invoice'),
          eq(invoices.status, 'paid'),
        ),
      )
      .limit(1)
      .execute();
    return !!row;
  }
}
