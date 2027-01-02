import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { AgentModule } from 'src/domains/agent/agent.module';
import { NotificationModule } from 'src/domains/notification/notification.module';
import { InboxModule } from '../inbox.module';
import { InstagramChannelsService } from './instagram-channels.service';
import { InstagramConnectService } from './instagram-connect.service';
import { InstagramGraph } from './instagram-graph';
import { InstagramInboundService } from './instagram-inbound.service';
import { InstagramMediaService } from './instagram-media.service';
import { INSTAGRAM_QUEUE } from './instagram-queue';
import { InstagramSenderService } from './instagram-sender.service';
import { InstagramProcessor } from './instagram.processor';

/**
 * Instagram DMs in Chats (workspace/docs/social-inbox/instagram.md):
 * connecting a store's account, its messages in, and replies out.
 */
@Module({
  imports: [
    InboxModule,
    AgentModule,
    NotificationModule,
    BullModule.registerQueue({ name: INSTAGRAM_QUEUE }),
  ],
  providers: [
    AwsService,
    InstagramGraph,
    InstagramChannelsService,
    InstagramConnectService,
    InstagramInboundService,
    InstagramMediaService,
    InstagramSenderService,
    InstagramProcessor,
  ],
  exports: [InstagramConnectService, InstagramInboundService],
})
export class InstagramModule {}
