import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { TrackJob } from 'src/infrastructure/schedule/track-job';
import { AbandonedCartService } from './abandoned-cart.service';

@Injectable()
export class AbandonedCartCronService {
  private readonly logger = new Logger(AbandonedCartCronService.name);

  constructor(private readonly abandonedCart: AbandonedCartService) {}

  // Run every 30 minutes
  @Cron('0,30 * * * *')
  @TrackJob('abandoned-carts')
  async runAbandonedCartCheck(): Promise<void> {
    this.logger.log('[AbandonedCartCron] Running abandoned cart sweep...');
    try {
      await this.abandonedCart.markAndNotifyAbandoned();
    } catch (err: any) {
      this.logger.error(
        `[AbandonedCartCron] Sweep failed: ${err?.message}`,
        err?.stack,
      );
    }
  }
}
