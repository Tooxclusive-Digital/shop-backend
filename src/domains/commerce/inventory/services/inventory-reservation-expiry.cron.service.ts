import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { TrackJob } from 'src/infrastructure/schedule/track-job';
import { InventoryStockService } from './inventory-stock.service';

@Injectable()
export class InventoryReservationExpiryCronService {
  private readonly logger = new Logger(
    InventoryReservationExpiryCronService.name,
  );

  constructor(private readonly stock: InventoryStockService) {}

  // Run every 15 minutes — tighter than the 48h WhatsApp TTL needs, but
  // cheap, and keeps any future shorter-TTL caller well covered too.
  @Cron('*/15 * * * *')
  @TrackJob('stock-holds')
  async runExpirySweep(): Promise<void> {
    this.logger.log(
      '[InventoryReservationExpiryCron] Running reservation expiry sweep...',
    );
    try {
      await this.stock.sweepExpiredReservations();
    } catch (err: any) {
      this.logger.error(
        `[InventoryReservationExpiryCron] Sweep failed: ${err?.message}`,
        err?.stack,
      );
    }
  }
}
