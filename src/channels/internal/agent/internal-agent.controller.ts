import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AgentToolsService } from 'src/domains/agent/services/agent-tools.service';
import { AGENT_TOOL_NAMES } from 'src/domains/agent/agent-tool-names';
import { sameSecret } from 'src/infrastructure/ai-service/turn-context';
import { verifyConversationContext } from 'src/infrastructure/ai-service/conversation-context';
import { RunToolDto } from '../assistant/dto/run-tool.dto';

/**
 * shop-ai runs the sales agent's tools here, one call per tool the model
 * asks for. Two locks: the shared AI_SERVICE_KEY, and the conversation
 * context the backend signed when the turn began. The company, store and
 * customer come only from that context, never from the request, so a
 * customer can't talk the agent into another shop's or another customer's
 * data.
 */
@Controller('internal/agent')
export class InternalAgentController {
  constructor(
    private readonly tools: AgentToolsService,
    private readonly config: ConfigService,
  ) {}

  @Post('tools/run')
  @HttpCode(200)
  run(
    @Headers('x-internal-key') key: string | undefined,
    @Headers('x-conversation-context') conversationContext: string | undefined,
    @Body() dto: RunToolDto,
  ) {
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

    if (!AGENT_TOOL_NAMES.includes(dto.name)) {
      return { error: `Unknown tool: ${dto.name}` };
    }
    // Only the turn's tools should come back (shop-ai offers just those),
    // but a model can name any: checkout links switched off means no cart.
    if (ctx.tools && !ctx.tools.includes(dto.name)) {
      return { error: `${dto.name} is switched off for this shop.` };
    }

    return this.tools.runTool(dto.name, dto.args ?? {}, {
      companyId: ctx.companyId,
      storeId: ctx.storeId,
      conversationId: ctx.conversationId,
      customerId: ctx.customerId,
      mode: ctx.mode,
    });
  }
}
