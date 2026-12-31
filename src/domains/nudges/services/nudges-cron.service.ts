import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { TrackJob } from 'src/infrastructure/schedule/track-job';
import { NudgesService } from './nudges.service';

@Injectable()
export class NudgesCronService {
  private readonly logger = new Logger(NudgesCronService.name);

  constructor(private readonly nudges: NudgesService) {}

  // Once a day — nudges are "worth noticing" signals, not real-time alerts.
  // periodKey is weekly, so re-detecting the same nudge on later days in
  // the same week is a harmless no-op (unique constraint + onConflictDoNothing
  // skip the write) rather than a duplicate row.
  @Cron('0 6 * * *')
  @TrackJob('daily-nudges')
  async generateDailyNudges(): Promise<void> {
    const stores = await this.nudges.getActiveStores();
    if (!stores.length) return;

    let created = 0;
    for (const store of stores) {
      try {
        created += await this.nudges.generateForStore(store);
      } catch (err: any) {
        this.logger.warn(
          `[Nudges] Failed to generate for store ${store.id}: ${err?.message}`,
        );
      }
    }

    if (created > 0) {
      this.logger.log(`[Nudges] Generated ${created} new nudge(s)`);
    }
  }
}
