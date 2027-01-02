import { Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { whereAmI } from 'src/domains/agent/where-am-i';
import { instagramMissing } from './instagram.config';
import { InstagramInboundService } from './instagram-inbound.service';
import { InstagramMediaService } from './instagram-media.service';
import { INSTAGRAM_QUEUE, type InstagramJobs } from './instagram-queue';
import { InstagramSenderService } from './instagram-sender.service';

/**
 * Instagram's messages in and out. The queue lives in Redis, which several
 * servers can share, so only one that's set up for Instagram takes its
 * jobs, and each says at start-up whether it does (like AgentQueueProcessor).
 */
@Processor(INSTAGRAM_QUEUE, { concurrency: 5, autorun: false })
export class InstagramProcessor
  extends WorkerHost
  implements OnApplicationBootstrap
{
  private readonly logger = new Logger(InstagramProcessor.name);

  constructor(
    private readonly inbound: InstagramInboundService,
    private readonly sender: InstagramSenderService,
    private readonly media: InstagramMediaService,
  ) {
    super();
  }

  onApplicationBootstrap() {
    const missing = instagramMissing();
    if (missing.length) {
      this.logger.log(
        `Instagram messages are not taken on ${whereAmI()}: ${missing.join(', ')} not set`,
      );
      return;
    }
    this.logger.log(`Instagram messages are taken on ${whereAmI()}`);
    this.worker.run().catch((err: Error) => {
      this.logger.error(`Instagram worker stopped: ${err.message}`);
    });
  }

  async process(job: Job): Promise<void> {
    const again = job.attemptsMade > 0;
    const lastTry = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    const data = job.data as unknown;
    switch (job.name as keyof InstagramJobs) {
      case 'inbound':
        return this.inbound.handle(data as InstagramJobs['inbound'], again);
      case 'echo':
        return this.inbound.handleEcho(data as InstagramJobs['echo']);
      case 'send':
        return this.sender.deliver(
          (data as InstagramJobs['send']).conversationId,
          lastTry,
        );
      case 'media':
        return this.media.copyFor(
          (data as InstagramJobs['media']).messageId,
          lastTry,
        );
      case 'contact':
        return this.inbound.fetchContact(
          (data as InstagramJobs['contact']).conversationId,
        );
    }
  }
}
