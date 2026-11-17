import { Module } from '@nestjs/common';
import { AgentModule } from 'src/domains/agent/agent.module';
import { InboxModule } from 'src/domains/inbox/inbox.module';
import { StorefrontChatController } from './storefront-chat.controller';

/** The website chat: customers talking to the store's agent and team. */
@Module({
  imports: [AgentModule, InboxModule],
  controllers: [StorefrontChatController],
})
export class StorefrontChatModule {}
