import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { TrackJob } from 'src/infrastructure/schedule/track-job';
import { AssistantSessionService } from './assistant-session.service';

/**
 * Deletes AI Assistant chats idle for 90 days, once a night. Production
 * only, like every cron (scheduledJobsEnabled). The list already hides them
 * after 90 days, so a missed night changes nothing anyone sees.
 */
@Injectable()
export class AssistantSessionCronService {
  private readonly logger = new Logger(AssistantSessionCronService.name);

  constructor(private readonly sessions: AssistantSessionService) {}

  @Cron('20 3 * * *')
  @TrackJob('assistant-chats')
  async purgeExpiredChats(): Promise<void> {
    try {
      const deleted = await this.sessions.purgeExpired();
      if (deleted) this.logger.log(`Deleted ${deleted} expired chats`);
    } catch (err: any) {
      this.logger.error(
        `Expired chat sweep failed: ${err?.message}`,
        err?.stack,
      );
    }
  }
}
