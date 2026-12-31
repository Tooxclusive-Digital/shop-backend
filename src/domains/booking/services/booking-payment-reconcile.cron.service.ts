import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { TrackJob } from 'src/infrastructure/schedule/track-job';
import { and, desc, eq, gte, lte } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import { bookingPaymentAttempts } from 'src/infrastructure/drizzle/schema';
import { reconcileWindow } from 'src/domains/commerce/checkout/checkout-payment-reconcile.cron.service';
import { BookingPaymentsService } from './booking-payments.service';

const BATCH = 200;

/**
 * Catches booking payments nobody confirmed: the guest closed the tab
 * before their browser checked, a transfer settled after they left, or the
 * webhook never came (Enterprise merchants' go to their own Paystack). Same
 * windows as card checkout's sweep.
 */
@Injectable()
export class BookingPaymentReconcileCronService {
  private readonly logger = new Logger(BookingPaymentReconcileCronService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DbType,
    private readonly bookingPayments: BookingPaymentsService,
  ) {}

  @Cron('*/15 * * * *')
  @TrackJob('booking-payments')
  async runSweep(): Promise<void> {
    try {
      await this.sweep(new Date());
    } catch (err: any) {
      this.logger.error(
        `[BookingPaymentReconcile] Sweep failed: ${err?.message}`,
        err?.stack,
      );
    }
  }

  async sweep(now: Date): Promise<{ checked: number; confirmed: number }> {
    const { oldest, newest } = reconcileWindow(now);

    const due = await this.db
      .select()
      .from(bookingPaymentAttempts)
      .where(
        and(
          eq(bookingPaymentAttempts.status, 'open'),
          gte(bookingPaymentAttempts.createdAt, oldest),
          lte(bookingPaymentAttempts.createdAt, newest),
        ),
      )
      .orderBy(desc(bookingPaymentAttempts.createdAt))
      .limit(BATCH)
      .execute();

    let confirmed = 0;
    for (const attempt of due) {
      try {
        const outcome = await this.bookingPayments.confirm(attempt);
        if (outcome.state === 'paid') {
          confirmed++;
          this.logger.log(
            `[BookingPaymentReconcile] ${attempt.reference} was paid but never confirmed; booking ${outcome.appointmentId}`,
          );
        }
      } catch (err: any) {
        if (err?.response?.status === 429) {
          this.logger.warn(
            '[BookingPaymentReconcile] Rate limited by Paystack; the rest wait for the next run',
          );
          break;
        }
        this.logger.warn(
          `[BookingPaymentReconcile] Could not check ${attempt.reference}: ${err?.message}`,
        );
      }
    }

    if (due.length > 0) {
      this.logger.log(
        `[BookingPaymentReconcile] Checked ${due.length} open booking payment(s), confirmed ${confirmed}`,
      );
    }
    return { checked: due.length, confirmed };
  }
}
