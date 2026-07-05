import { Module } from '@nestjs/common';
import { AssistantController } from './assistant.controller';
import { AssistantModule } from 'src/domains/assistant/assistant.module';

@Module({
  imports: [AssistantModule],
  controllers: [AssistantController],
})
export class AssistantAdminModule {}
