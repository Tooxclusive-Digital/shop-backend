import { Module } from '@nestjs/common';
import { AssistantModule } from 'src/domains/assistant/assistant.module';
import { InternalAssistantController } from './assistant/internal-assistant.controller';
import { AgentModule } from 'src/domains/agent/agent.module';
import { InternalAgentController } from './agent/internal-agent.controller';

/**
 * Routes only shop-ai calls (/api/internal/...), each locked by the shared
 * AI_SERVICE_KEY. Not for browsers or apps.
 */
@Module({
  imports: [AssistantModule, AgentModule],
  controllers: [InternalAssistantController, InternalAgentController],
})
export class InternalChannelModule {}
