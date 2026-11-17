import { Module } from '@nestjs/common';
import { AgentModule } from 'src/domains/agent/agent.module';
import { InboxModule } from 'src/domains/inbox/inbox.module';
import { InboxController } from './inbox.controller';

/** Chats in the admin. */
@Module({
  imports: [AgentModule, InboxModule],
  controllers: [InboxController],
})
export class InboxAdminModule {}
