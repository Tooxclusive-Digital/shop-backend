import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { and, eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { invoices } from 'src/infrastructure/drizzle/schema';
import type { DomainEventPayloads } from 'src/infrastructure/events/domain-events';
import { DeliveriesService } from './deliveries.service';

/**
 * Keeps each order's delivery in step with the order: paid, sent for
 * dispatch, packed, cancelled, refunded, or changed to or from Delivery.
 * syncForOrder reads the order as it is now, so the order and number of
 * events don't matter.
 */
@Injectable()
export class DeliveriesListener {
  private readonly logger = new Logger(DeliveriesListener.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly deliveries: DeliveriesService,
  ) {}

  @OnEvent('payment.succeeded', { async: true })
  async onPayment(e: DomainEventPayloads['payment.succeeded']) {
    const orderId = e.orderId ?? (await this.orderOfInvoice(e));
    if (orderId) await this.sync(e.companyId, orderId, null);
  }

  @OnEvent('order.fulfilled', { async: true })
  async onFulfilled(e: DomainEventPayloads['order.fulfilled']) {
    await this.sync(e.companyId, e.orderId, null);
  }

  @OnEvent('order.changed', { async: true })
  async onChanged(e: DomainEventPayloads['order.changed']) {
    await this.sync(e.companyId, e.orderId, e.actorId ?? null);
  }

  @OnEvent('order.dispatch_requested', { async: true })
  async onDispatchRequested(
    e: DomainEventPayloads['order.dispatch_requested'],
  ) {
    try {
      await this.deliveries.onDispatchRequested(
        e.companyId,
        e.orderId,
        e.actorId ?? null,
      );
    } catch (err: any) {
      this.logger.error(
        `Delivery sync failed for order ${e.orderId}: ${err?.message ?? err}`,
      );
    }
  }

  private async sync(
    companyId: string,
    orderId: string,
    actorId: string | null,
  ) {
    try {
      await this.deliveries.syncForOrder(companyId, orderId, actorId);
    } catch (err: any) {
      this.logger.error(
        `Delivery sync failed for order ${orderId}: ${err?.message ?? err}`,
      );
    }
  }

  private async orderOfInvoice(
    e: DomainEventPayloads['payment.succeeded'],
  ): Promise<string | null> {
    if (!e.invoiceId) return null;
    try {
      const [row] = await this.db
        .select({ orderId: invoices.orderId })
        .from(invoices)
        .where(
          and(
            eq(invoices.companyId, e.companyId),
            eq(invoices.id, e.invoiceId),
          ),
        )
        .limit(1)
        .execute();
      return row?.orderId ?? null;
    } catch {
      return null;
    }
  }
}
