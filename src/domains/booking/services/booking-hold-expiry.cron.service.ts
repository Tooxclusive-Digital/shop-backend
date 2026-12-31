import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { TrackJob } from 'src/infrastructure/schedule/track-job';
import { BookingCheckoutService } from './booking-checkout.service';

// Same pattern as InventoryReservationExpiryCronService — a TTL-backed
// hold needs a sweep since nothing else releases it once the customer
// abandons checkout without paying.
@Injectable()
export class BookingHoldExpiryCronService {
  private readonly logger = new Logger(BookingHoldExpiryCronService.name);

  constructor(private readonly bookingCheckout: BookingCheckoutService) {}

  @Cron('*/15 * * * *')
  @TrackJob('booking-holds')
  async runExpirySweep(): Promise<void> {
    try {
      const count = await this.bookingCheckout.sweepExpiredHolds();
      if (count > 0) {
        this.logger.log(
          `[BookingHoldExpiryCron] Released ${count} expired booking hold(s).`,
        );
      }
    } catch (err: any) {
      this.logger.error(
        `[BookingHoldExpiryCron] Sweep failed: ${err?.message}`,
        err?.stack,
      );
    }
  }
}
