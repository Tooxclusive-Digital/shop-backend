import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { AgentModule } from 'src/domains/agent/agent.module';
import { NotificationModule } from 'src/domains/notification/notification.module';
import { InboxModule } from '../inbox.module';
import { ChatAlertsProcessor } from './chat-alerts.processor';
import { CHAT_ALERTS_QUEUE, ChatAlertsService } from './chat-alerts.service';

/** Telling the team a customer is waiting in Chats. */
@Module({
  imports: [
    InboxModule,
    NotificationModule,
    AgentModule,
    BullModule.registerQueue({ name: CHAT_ALERTS_QUEUE }),
  ],
  providers: [ChatAlertsService, ChatAlertsProcessor],
})
export class ChatAlertsModule {}
