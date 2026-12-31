import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { TrackJob } from 'src/infrastructure/schedule/track-job';
import { and, desc, eq, gte, lte, inArray } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import { checkoutPaymentAttempts } from 'src/infrastructure/drizzle/schema';
import { CheckoutCardPaymentService } from './checkout-card-payment.service';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const BATCH = 200;

/** Recent attempts every run; older ones hourly for two days, by when only a slow transfer is left to catch. */
export function reconcileWindow(now: Date): { oldest: Date; newest: Date } {
  const hourly = now.getUTCMinutes() < 15;
  return {
    oldest: new Date(now.getTime() - (hourly ? 48 : 3) * HOUR),
    // The shopper's own browser normally confirms within minutes.
    newest: new Date(now.getTime() - 10 * MINUTE),
  };
}

/**
 * Catches card payments nobody confirmed: the shopper closed the tab before
 * their browser checked, a transfer settled after they left, or the webhook
 * never came (Enterprise merchants' go to their own Paystack account). Each
 * open attempt is asked about directly; a paid one becomes its order.
 */
@Injectable()
export class CheckoutPaymentReconcileCronService {
  private readonly logger = new Logger(
    CheckoutPaymentReconcileCronService.name,
  );

  constructor(
    @Inject(DRIZZLE) private readonly db: DbType,
    private readonly cardPayments: CheckoutCardPaymentService,
  ) {}

  @Cron('*/15 * * * *')
  @TrackJob('checkout-payments')
  async runSweep(): Promise<void> {
    try {
      await this.sweep(new Date());
    } catch (err: any) {
      this.logger.error(
        `[CheckoutPaymentReconcile] Sweep failed: ${err?.message}`,
        err?.stack,
      );
    }
  }

  async sweep(now: Date): Promise<{ checked: number; confirmed: number }> {
    const { oldest, newest } = reconcileWindow(now);

    const due = await this.db
      .select()
      .from(checkoutPaymentAttempts)
      .where(
        and(
          inArray(checkoutPaymentAttempts.provider, ['paystack', 'stripe']),
          eq(checkoutPaymentAttempts.status, 'open'),
          gte(checkoutPaymentAttempts.createdAt, oldest),
          lte(checkoutPaymentAttempts.createdAt, newest),
        ),
      )
      .orderBy(desc(checkoutPaymentAttempts.createdAt))
      .limit(BATCH)
      .execute();

    let confirmed = 0;
    for (const attempt of due) {
      try {
        const outcome = await this.cardPayments.confirm(attempt);
        if (outcome.state === 'paid') {
          confirmed++;
          this.logger.log(
            `[CheckoutPaymentReconcile] ${attempt.reference} was paid but never confirmed; order ${outcome.orderId}`,
          );
        }
      } catch (err: any) {
        if (err?.response?.status === 429) {
          this.logger.warn(
            '[CheckoutPaymentReconcile] Rate limited by Paystack; the rest wait for the next run',
          );
          break;
        }
        this.logger.warn(
          `[CheckoutPaymentReconcile] Could not check ${attempt.reference}: ${err?.message}`,
        );
      }
    }

    if (due.length > 0) {
      this.logger.log(
        `[CheckoutPaymentReconcile] Checked ${due.length} open card payment(s), confirmed ${confirmed}`,
      );
    }
    return { checked: due.length, confirmed };
  }
}
