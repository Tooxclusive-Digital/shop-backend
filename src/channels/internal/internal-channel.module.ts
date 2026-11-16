import { Module } from '@nestjs/common';
import { AssistantModule } from 'src/domains/assistant/assistant.module';
import { InternalAssistantController } from './assistant/internal-assistant.controller';

/**
 * Routes only shop-ai calls (/api/internal/...), each locked by the shared
 * AI_SERVICE_KEY. Not for browsers or apps.
 */
@Module({
  imports: [AssistantModule],
  controllers: [InternalAssistantController],
})
export class InternalChannelModule {}
