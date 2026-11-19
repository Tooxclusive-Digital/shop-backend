import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { CHAT_ALERTS_QUEUE, ChatAlertsService } from './chat-alerts.service';

/**
 * The check five minutes after a handover. Its own queue, so a server on
 * the same Redis running older code (one without this check) never takes
 * the job and drops it.
 */
@Processor(CHAT_ALERTS_QUEUE, { concurrency: 5 })
export class ChatAlertsProcessor extends WorkerHost {
  private readonly logger = new Logger(ChatAlertsProcessor.name);

  constructor(private readonly alerts: ChatAlertsService) {
    super();
  }

  async process(
    job: Job<{ conversationId: string; handedOverAt: string }>,
  ): Promise<void> {
    if (job.name !== 'waiting') return;
    try {
      await this.alerts.stillWaiting(
        job.data.conversationId,
        new Date(job.data.handedOverAt),
      );
    } catch (err: any) {
      this.logger.warn(
        `Waiting check failed for ${job.data.conversationId}: ${err?.message}`,
      );
    }
  }
}
