import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorator/current-user.decorator';
import { User } from 'src/domains/iam/types/user.type';
import {
  ConversationsService,
  type Conversation,
} from 'src/domains/inbox/conversations.service';
import { AgentLiveService } from 'src/domains/agent/services/agent-live.service';
import { AgentSettingsService } from 'src/domains/agent/services/agent-settings.service';
import {
  InboxListQueryDto,
  InboxReplyDto,
  InboxStatusDto,
  InboxStoreQueryDto,
} from './dto/inbox.dto';

/**
 * Chats: every conversation with customers in the store, from the website
 * and Instagram, the agent's and the team's. Reading takes inbox.read;
 * replying, taking over and handing back take inbox.reply; closing takes
 * inbox.manage.
 */
@Controller('admin/inbox')
@UseGuards(JwtAuthGuard)
export class InboxController extends BaseController {
  constructor(
    private readonly conversations: ConversationsService,
    private readonly live: AgentLiveService,
    private readonly settings: AgentSettingsService,
  ) {
    super();
  }

  /**
   * How many chats wait in each tab, how many are unread, and who the
   * agent is (its name and face, for everyone who sees Chats, not only
   * those who set it up).
   */
  @Get('counts')
  @SetMetadata('permissions', ['inbox.read'])
  async counts(@CurrentUser() user: User, @Query() query: InboxStoreQueryDto) {
    const [counts, agent, instagram] = await Promise.all([
      this.conversations.counts(user.companyId, query.storeId, query.channel),
      this.settings.get(user.companyId, query.storeId),
      this.conversations.usesInstagram(user.companyId, query.storeId),
    ]);
    // Where the agent answers now.
    const answersOn =
      agent && !agent.paused
        ? agent.channels.filter(
            (c) => c === 'web' || (c === 'instagram' && instagram),
          )
        : [];
    return {
      ...counts,
      // Where the store's chats come from, for the channel filter.
      channels: instagram ? ['web', 'instagram'] : ['web'],
      // Not "agent": that's the count of chats the agent is answering.
      agentProfile: agent
        ? {
            name: agent.name,
            persona: agent.persona,
            live: answersOn.length > 0,
            channels: answersOn,
          }
        : null,
    };
  }

  @Get('conversations')
  @SetMetadata('permissions', ['inbox.read'])
  list(@CurrentUser() user: User, @Query() query: InboxListQueryDto) {
    return this.conversations.list(
      user.companyId,
      query.storeId,
      query.tab ?? 'all',
      { before: query.before ?? null, channel: query.channel ?? null },
    );
  }

  /** One chat; opening it marks it read. */
  @Get('conversations/:id')
  @SetMetadata('permissions', ['inbox.read'])
  async thread(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const thread = await this.conversations.thread(user.companyId, id);
    if (thread.conversation.unreadCount > 0) {
      await this.conversations.markRead(id);
    }
    return thread;
  }

  /**
   * The team's reply to the customer. Replying takes the chat over: the
   * agent stops answering it until it's handed back.
   */
  @Post('conversations/:id/messages')
  @HttpCode(200)
  @SetMetadata('permissions', ['inbox.reply'])
  async reply(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: InboxReplyDto,
  ) {
    const conversation = await this.open(user, id);
    const reply = await this.conversations.replyState(conversation);
    if (!reply.open) {
      throw new ConflictException(
        reply.reason === 'window'
          ? "Instagram only allows replies for 24 hours after the customer's last message. You can reply when they write again."
          : 'Instagram needs connecting again. Do that in Settings, then reply.',
      );
    }
    // Whoever replies first has the chat, after a handover too: they're the
    // one told when the customer writes again.
    if (conversation.handledBy !== 'team' || !conversation.assignedUserId) {
      await this.conversations.takeOver(conversation, user.id);
    }
    const message = await this.conversations.addMessage(conversation, {
      author: 'staff',
      body: dto.body.trim(),
      sentByUserId: user.id,
    });
    await this.conversations.markRead(id);
    return { message };
  }

  @Post('conversations/:id/take-over')
  @HttpCode(200)
  @SetMetadata('permissions', ['inbox.reply'])
  async takeOver(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const conversation = await this.open(user, id);
    if (conversation.handledBy !== 'team') {
      await this.conversations.takeOver(conversation, user.id);
      await this.conversations.addMessage(conversation, {
        author: 'system',
        body: `${user.firstName ?? 'The team'} took over the chat.`,
        sentByUserId: user.id,
      });
    }
    return { ok: true };
  }

  /**
   * Back to the agent. If the customer is waiting on a reply, the agent
   * answers it.
   */
  @Post('conversations/:id/hand-back')
  @HttpCode(200)
  @SetMetadata('permissions', ['inbox.reply'])
  async handBack(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const conversation = await this.open(user, id);
    if (conversation.handledBy === 'agent') return { ok: true };
    await this.conversations.handBack(conversation);
    const agent = await this.settings.get(user.companyId, conversation.storeId);
    await this.conversations.addMessage(conversation, {
      author: 'system',
      body: `${user.firstName ?? 'The team'} handed the chat back to ${agent?.name ?? 'the assistant'}.`,
      sentByUserId: user.id,
    });
    if (await this.conversations.customerSpokeLast(id)) {
      const last = await this.conversations.lastCustomerMessageId(id);
      if (last) await this.live.queueReply(id, `${last}-back-${Date.now()}`);
    }
    return { ok: true };
  }

  @Post('conversations/:id/status')
  @HttpCode(200)
  @SetMetadata('permissions', ['inbox.manage'])
  async status(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: InboxStatusDto,
  ) {
    await this.conversations.getForCompany(user.companyId, id);
    await this.conversations.setStatus(id, dto.status);
    return { ok: true };
  }

  /** The chat, in this company and still open. */
  private async open(user: User, id: string): Promise<Conversation> {
    const conversation = await this.conversations.getForCompany(
      user.companyId,
      id,
    );
    if (conversation.status !== 'open') {
      throw new ForbiddenException('Reopen the chat first.');
    }
    return conversation;
  }
}
