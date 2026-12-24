import { Module } from '@nestjs/common';
import { AssistantModule } from 'src/domains/assistant/assistant.module';
import { InternalAssistantController } from './assistant/internal-assistant.controller';
import { AgentModule } from 'src/domains/agent/agent.module';
import { InternalAgentController } from './agent/internal-agent.controller';
import { InternalPhotosController } from './photos/internal-photos.controller';

/**
 * Routes only our own servers call (/api/internal/...): shop-ai's, locked by
 * the shared AI_SERVICE_KEY, and the storefront's (photos), locked by
 * NEXT_REVALIDATE_SECRET. Not for browsers or apps.
 */
@Module({
  imports: [AssistantModule, AgentModule],
  controllers: [
    InternalAssistantController,
    InternalAgentController,
    InternalPhotosController,
  ],
})
export class InternalChannelModule {}
