import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { AGENT_QUEUE, AgentLiveService } from './services/agent-live.service';

/** The agent's replies to customers, a few chats at a time. */
@Processor(AGENT_QUEUE, { concurrency: 5 })
export class AgentQueueProcessor extends WorkerHost {
  constructor(private readonly live: AgentLiveService) {
    super();
  }

  async process(job: Job<{ conversationId: string }>): Promise<void> {
    if (job.name === 'reply') {
      await this.live.respond(job.data.conversationId);
    }
  }
}
