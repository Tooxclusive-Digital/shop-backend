import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  NotFoundException,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { StorefrontGuard } from '../common/guard/storefront.guard';
import { OptionalCustomerGuard } from '../common/guard/optional-customer.guard';
import { CurrentStoreId } from '../common/decorators/current-store.decorator';
import { CurrentCompanyId } from '../common/decorators/current-company-id.decorator';
import { CurrentCustomer } from '../common/decorators/current-customer.decorator';
import { AuthCustomer } from '../common/types/customers';
import {
  ConversationsService,
  type Conversation,
  type ConversationMessage,
} from 'src/domains/inbox/conversations.service';
import { AgentLiveService } from 'src/domains/agent/services/agent-live.service';
import { DomainEvents } from 'src/infrastructure/events/domain-events';
import {
  ChatContactDto,
  ChatMessageDto,
  ChatMessagesQueryDto,
  StartChatDto,
} from './dto/chat.dto';

/**
 * The website chat, for the store whose domain the request comes from. A
 * visitor starts a chat and gets a token; the token is the only way back
 * into it (sent as X-Chat-Token). A signed-in customer's chat is linked to
 * them. The agent answers when it's live on the website; otherwise the
 * chat waits for the team.
 */
@Controller('storefront/chat')
@UseGuards(StorefrontGuard, OptionalCustomerGuard)
export class StorefrontChatController extends BaseController {
  constructor(
    private readonly conversations: ConversationsService,
    private readonly live: AgentLiveService,
    private readonly events: DomainEvents,
  ) {
    super();
  }

  /**
   * Whether the website shows the agent's chat, and how it introduces
   * itself. Out of credits it doesn't, and the storefront shows its
   * WhatsApp button instead.
   */
  @Get('agent')
  async agent(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Headers('x-chat-token') token?: string,
  ) {
    // A visitor in an open chat keeps it even when the agent can't pay
    // for replies any more (shownOnWeb).
    const conversation = token
      ? await this.conversations.findByVisitorToken(storeId, token)
      : null;
    const agent = await this.live.shownOnWeb(companyId, storeId, {
      inChat: conversation?.status === 'open',
    });
    if (!agent) return { live: false };
    return {
      live: true,
      name: agent.name,
      persona: agent.persona,
      avatarUrl: agent.avatarUrl,
      greeting: agent.greeting,
      helpMeChoose: agent.selling.helpMeChoose,
      askContact: agent.selling.askContact,
    };
  }

  @Post()
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async start(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @CurrentCustomer() customer: AuthCustomer | undefined,
    @Body() dto: StartChatDto,
  ) {
    const { conversation, token } = await this.conversations.startWebChat(
      companyId,
      storeId,
      {
        customerId:
          customer && customer.companyId === companyId ? customer.id : null,
        pageUrl: dto.pageUrl ?? null,
        productSlug: dto.productSlug ?? null,
      },
    );
    return { token, conversationId: conversation.id };
  }

  /** The customer's message. The agent's reply follows shortly. */
  @Post('messages')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async send(
    @CurrentStoreId() storeId: string,
    @Headers('x-chat-token') token: string,
    @Body() dto: ChatMessageDto,
  ) {
    const conversation = await this.chat(storeId, token);
    const message = await this.conversations.addMessage(conversation, {
      author: 'customer',
      body: dto.text.trim(),
    });
    if (conversation.handledBy === 'agent' && conversation.status === 'open') {
      await this.live.queueReply(conversation.id, message.id);
    } else if (
      conversation.handledBy === 'team' &&
      conversation.status === 'open' &&
      conversation.assignedUserId
    ) {
      // Someone has the chat: they're told the customer wrote.
      this.events.emit('chat.customer_replied', {
        companyId: conversation.companyId,
        storeId: conversation.storeId,
        conversationId: conversation.id,
        userId: conversation.assignedUserId,
      });
    }
    return { message: shown(message) };
  }

  /** New messages since the visitor's last one, and whether a reply is coming. */
  @Get('messages')
  async messages(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Headers('x-chat-token') token: string,
    @Query() query: ChatMessagesQueryDto,
  ) {
    const conversation = await this.chat(storeId, token);
    const messages = await this.conversations.messagesAfter(
      conversation.id,
      query.after,
    );
    return {
      // Events ("taken over", "handed back") are for the team.
      messages: messages.filter((m) => m.direction !== 'event').map(shown),
      typing: await this.replyComing(companyId, storeId, conversation),
      handledBy: conversation.handledBy,
    };
  }

  /** The guest's name, phone or email, for the team to follow up. */
  @Put('contact')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async contact(
    @CurrentStoreId() storeId: string,
    @Headers('x-chat-token') token: string,
    @Body() dto: ChatContactDto,
  ) {
    const conversation = await this.chat(storeId, token);
    await this.conversations.setContact(conversation.id, {
      ...(dto.name !== undefined ? { name: dto.name.trim() || null } : {}),
      ...(dto.phone !== undefined ? { phone: dto.phone.trim() || null } : {}),
      ...(dto.email !== undefined
        ? { email: dto.email.trim().toLowerCase() || null }
        : {}),
    });
    return { ok: true };
  }

  private async chat(storeId: string, token: string) {
    const conversation = await this.conversations.findByVisitorToken(
      storeId,
      token,
    );
    if (!conversation) throw new NotFoundException('Chat not found');
    return conversation;
  }

  /**
   * The agent is about to answer: it handles the chat, it's live, and the
   * customer spoke last.
   */
  private async replyComing(
    companyId: string,
    storeId: string,
    conversation: Conversation,
  ) {
    if (conversation.handledBy !== 'agent' || conversation.status !== 'open') {
      return false;
    }
    const [last] = (
      await this.conversations.recentMessages(conversation.id, 1)
    ).slice(-1);
    if (!last || last.author !== 'customer') return false;
    return !!(await this.live.liveOn(companyId, storeId, 'web'));
  }
}

/** A message as the visitor sees it: no staff ids or log ids. */
function shown(m: ConversationMessage) {
  return {
    id: m.id,
    author: m.author,
    body: m.body,
    createdAt: m.createdAt,
  };
}
