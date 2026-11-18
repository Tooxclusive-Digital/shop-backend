import { Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { AGENT_QUEUE, AgentLiveService } from './services/agent-live.service';
import { whereAmI } from './where-am-i';

/** What the agent needs to reach shop-ai. */
const NEEDS = ['AI_SERVICE_URL', 'AI_SERVICE_KEY'] as const;

/**
 * The agent's replies to customers, a few chats at a time.
 *
 * The queue lives in Redis, so every server on that Redis would take its
 * jobs. One that can't reach shop-ai (another service on the same Redis,
 * set up without the AI variables) would leave the chat to the team every
 * time, so it doesn't take them at all: the worker starts only where both
 * variables are set, and says so at start-up either way.
 */
@Processor(AGENT_QUEUE, { concurrency: 5, autorun: false })
export class AgentQueueProcessor
  extends WorkerHost
  implements OnApplicationBootstrap
{
  private readonly logger = new Logger(AgentQueueProcessor.name);

  constructor(
    private readonly live: AgentLiveService,
    private readonly config: ConfigService,
  ) {
    super();
  }

  onApplicationBootstrap() {
    const missing = NEEDS.filter((k) => !this.config.get<string>(k));
    if (missing.length) {
      this.logger.warn(
        `Agent replies are not taken on ${whereAmI()}: ${missing.join(' and ')} not set`,
      );
      return;
    }
    this.logger.log(`Agent replies are taken on ${whereAmI()}`);
    this.worker.run().catch((err: Error) => {
      this.logger.error(`Agent reply worker stopped: ${err.message}`);
    });
  }

  async process(job: Job<{ conversationId: string }>): Promise<void> {
    if (job.name === 'reply') {
      await this.live.respond(job.data.conversationId);
    }
  }
}
