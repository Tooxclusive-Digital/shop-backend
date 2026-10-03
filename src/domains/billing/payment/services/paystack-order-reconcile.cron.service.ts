import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { and, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import { orders, payments } from 'src/infrastructure/drizzle/schema';
import { orderPaymentReference, PaystackService } from './paystack.service';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const BATCH = 200;

// Unique references went live at 16:25 UTC; an order started before then may carry its bare order number instead.
const UNIQUE_REFERENCES_FROM = new Date('2026-10-03T16:30:00Z');

/** Recent orders every run; older ones hourly for two days, by when only a slow transfer is left to catch. */
export function reconcileWindow(now: Date): { oldest: Date; newest: Date } {
  const hourly = now.getUTCMinutes() < 15;
  return {
    oldest: new Date(now.getTime() - (hourly ? 48 : 3) * HOUR),
    // Checkout's own check normally lands within minutes.
    newest: new Date(now.getTime() - 10 * MINUTE),
  };
}

/**
 * Catches Paystack order payments nobody confirmed: the customer closed the
 * tab before checkout's own check ran, a transfer settled after they left, or
 * the webhook never came (Enterprise merchants' go to their own account).
 * Each order still awaiting payment is checked with Paystack directly.
 */
@Injectable()
export class PaystackOrderReconcileCronService {
  private readonly logger = new Logger(PaystackOrderReconcileCronService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DbType,
    private readonly paystack: PaystackService,
  ) {}

  @Cron('*/15 * * * *')
  async runSweep(): Promise<void> {
    try {
      await this.sweep(new Date());
    } catch (err: any) {
      this.logger.error(
        `[PaystackReconcile] Sweep failed: ${err?.message}`,
        err?.stack,
      );
    }
  }

  async sweep(now: Date): Promise<{ checked: number; confirmed: number }> {
    const { oldest, newest } = reconcileWindow(now);

    const due = await this.db
      .select({
        id: orders.id,
        orderNumber: orders.orderNumber,
        createdAt: orders.createdAt,
      })
      .from(payments)
      .innerJoin(
        orders,
        and(
          eq(orders.id, payments.orderId),
          eq(orders.companyId, payments.companyId),
        ),
      )
      .where(
        and(
          eq(payments.method, 'gateway'),
          eq(payments.provider, 'paystack'),
          eq(payments.status, 'pending'),
          // Cancelled includes orders whose stock hold ran out; a late payment brings those back.
          inArray(orders.status, ['pending_payment', 'cancelled']),
          gte(orders.createdAt, oldest),
          lte(orders.createdAt, newest),
        ),
      )
      .orderBy(desc(orders.createdAt))
      .limit(BATCH)
      .execute();

    let confirmed = 0;
    for (const order of due) {
      try {
        if (await this.confirm(order)) confirmed++;
      } catch (err: any) {
        if (err?.response?.status === 429) {
          this.logger.warn(
            '[PaystackReconcile] Rate limited by Paystack; the rest wait for the next run',
          );
          break;
        }
        // Usually a charge that doesn't match its order (amount, store); it stays unpaid for the merchant to look at.
        this.logger.warn(
          `[PaystackReconcile] Could not confirm order ${order.id}: ${err?.message}`,
        );
      }
    }

    if (due.length > 0) {
      this.logger.log(
        `[PaystackReconcile] Checked ${due.length} unpaid order(s), confirmed ${confirmed}`,
      );
    }
    return { checked: due.length, confirmed };
  }

  private async confirm(order: {
    id: string;
    orderNumber: string;
    createdAt: Date | null;
  }): Promise<boolean> {
    // Storefront checkout pays with the order number, made unique per order at initialize.
    const references = [orderPaymentReference(order.orderNumber, order.id)];
    if (!order.createdAt || order.createdAt < UNIQUE_REFERENCES_FROM) {
      references.push(order.orderNumber);
    }

    for (const reference of references) {
      const outcome = await this.paystack.syncOrderPayment(order.id, reference);
      if (outcome === 'synced') {
        this.logger.log(
          `[PaystackReconcile] Order ${order.id} was paid (${reference}) but never confirmed; recorded it now`,
        );
        return true;
      }
      if (outcome !== 'not_found') return false;
    }
    return false;
  }
}
