import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { TrackJob } from 'src/infrastructure/schedule/track-job';
import { ReviewRequestsService } from './review-requests.service';

@Injectable()
export class ReviewRequestsCronService {
  private readonly logger = new Logger(ReviewRequestsCronService.name);

  constructor(private readonly requests: ReviewRequestsService) {}

  // Hourly, off the half-hour slots the cart reminders use. Each company
  // is only emailed in its own sending hours (review-email-hours.ts).
  @Cron('15 * * * *')
  @TrackJob('review-requests')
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
