import { Module } from '@nestjs/common';
import { AgentController } from './agent.controller';
import { AgentModule } from 'src/domains/agent/agent.module';

@Module({
  imports: [AgentModule],
  controllers: [AgentController],
})
export class AgentAdminModule {}
