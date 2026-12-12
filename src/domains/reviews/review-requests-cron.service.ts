import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ReviewRequestsService } from './review-requests.service';

@Injectable()
export class ReviewRequestsCronService {
  private readonly logger = new Logger(ReviewRequestsCronService.name);

  constructor(private readonly requests: ReviewRequestsService) {}

  // Hourly, off the half-hour slots the cart reminders use.
  @Cron('15 * * * *')
  async run(): Promise<void> {
    try {
      await this.requests.sendDue();
    } catch (err: any) {
      this.logger.error(
        `[ReviewRequestsCron] Sweep failed: ${err?.message}`,
        err?.stack,
      );
    }
  }
}
