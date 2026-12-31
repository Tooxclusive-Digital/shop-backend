import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { TrackJob } from 'src/infrastructure/schedule/track-job';
import { PlatformHealthService } from './platform-health.service';

/** Production only, like every cron (scheduledJobsEnabled). */
@Injectable()
export class PlatformHealthCronService {
  private readonly logger = new Logger(PlatformHealthCronService.name);

  constructor(private readonly health: PlatformHealthService) {}

  // 05:30 UTC is 06:30 in Lagos: one email at most, before the day starts.
  @Cron('30 5 * * *')
  @TrackJob('health-checks')
  async runDaily(): Promise<void> {
    try {
      const sent = await this.health.runAndNotify();
      if (sent) this.logger.log(`Emailed the owners ${sent} health problem(s)`);
    } catch (err: any) {
      this.logger.error(`Health checks failed: ${err?.message}`, err?.stack);
    }
  }
}
