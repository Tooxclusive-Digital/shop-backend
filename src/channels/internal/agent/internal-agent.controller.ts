import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AGENT_DATA_NAMES,
  AgentDataService,
  CART_DATA,
  SERVICE_DATA,
} from 'src/domains/agent/services/agent-data.service';
import {
  CART_TOOLS,
  SERVICE_TOOLS,
} from 'src/domains/agent/agent-tool-names';
import { sameSecret } from 'src/infrastructure/ai-service/turn-context';
import {
  verifyConversationContext,
  type ConversationContext,
} from 'src/infrastructure/ai-service/conversation-context';
import { RunToolDto } from '../assistant/dto/run-tool.dto';

/**
 * The data shop-ai's Temi tools run on: products, delivery, pickup, the
 * shop, the customer's orders and the chat's cart, with no wording (the
 * tools themselves are shop-ai's). Two locks: the shared AI_SERVICE_KEY,
 * and the conversation context the backend signed when the turn began.
 * The company, store and customer come only from that context, never from
 * the request, so a customer can't talk the agent into another shop's or
 * another customer's data.
 */
@Controller('internal/agent')
export class InternalAgentController {
  constructor(
    private readonly data: AgentDataService,
    private readonly config: ConfigService,
  ) {}

  @Post('data/run')
  @HttpCode(200)
  runData(
    @Headers('x-internal-key') key: string | undefined,
    @Headers('x-conversation-context') conversationContext: string | undefined,
    @Body() dto: RunToolDto,
  ) {
    const ctx = this.verify(key, conversationContext);

    if (!AGENT_DATA_NAMES.includes(dto.name)) {
      return { error: `Unknown data: ${dto.name}` };
    }
    // The cart only for a turn that may fill one: checkout links switched
    // off means no cart tools, and so no cart.
    if (
      CART_DATA.has(dto.name) &&
      ctx.tools &&
      !ctx.tools.some((t) => CART_TOOLS.has(t))
    ) {
      return { error: 'The cart is switched off for this shop.' };
    }
    // Services only for a turn with the service tools: a store that takes
    // bookings.
    if (
      SERVICE_DATA.has(dto.name) &&
      ctx.tools &&
      !ctx.tools.some((t) => SERVICE_TOOLS.has(t))
    ) {
      return { error: "This shop doesn't take bookings." };
    }

    return this.data.run(dto.name, dto.args ?? {}, scopeOf(ctx));
  }

  private verify(
    key: string | undefined,
    conversationContext: string | undefined,
  ): ConversationContext {
    const expected = this.config.get<string>('AI_SERVICE_KEY');
    if (!expected || !key || !sameSecret(key, expected)) {
      throw new UnauthorizedException();
    }
    const ctx = verifyConversationContext(conversationContext, expected);
    if (!ctx) {
      throw new UnauthorizedException(
        'Conversation context is missing, invalid or expired',
      );
    }
    return ctx;
  }
}

/** The shop, customer and chat, only ever from the signed context. */
function scopeOf(ctx: ConversationContext) {
  return {
    companyId: ctx.companyId,
    storeId: ctx.storeId,
    conversationId: ctx.conversationId,
    customerId: ctx.customerId,
    mode: ctx.mode,
  };
}
