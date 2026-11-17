import { Module } from '@nestjs/common';
import { ConversationsService } from './conversations.service';

/** Conversations with customers, on every channel. */
@Module({
  providers: [ConversationsService],
  exports: [ConversationsService],
})
export class InboxModule {}
