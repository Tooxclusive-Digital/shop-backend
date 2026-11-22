import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { canUseTool } from 'src/domains/assistant/services/assistant-tool-access';
import { AssistantToolsService } from 'src/domains/assistant/services/assistant-tools.service';
import {
  sameSecret,
  verifyTurnContext,
} from 'src/infrastructure/ai-service/turn-context';
import { RunToolDto } from './dto/run-tool.dto';

/**
 * shop-ai runs the AI Assistant's tools here, one call per tool the model
 * asks for. Two locks: the shared AI_SERVICE_KEY, and the turn context the
 * backend signed when the turn began. The company, store and permissions
 * come only from that context, never from the request, so a tool reads
 * exactly what the person who asked may see.
 */
@Controller('internal/assistant')
export class InternalAssistantController {
  constructor(
    private readonly tools: AssistantToolsService,
    private readonly config: ConfigService,
  ) {}

  @Post('tools/run')
  @HttpCode(200)
  run(
    @Headers('x-internal-key') key: string | undefined,
    @Headers('x-turn-context') turnContext: string | undefined,
    @Body() dto: RunToolDto,
  ) {
    const expected = this.config.get<string>('AI_SERVICE_KEY');
    if (!expected || !key || !sameSecret(key, expected)) {
      throw new UnauthorizedException();
    }
    const ctx = verifyTurnContext(turnContext, expected);
    if (!ctx) {
      throw new UnauthorizedException(
        'Turn context is missing, invalid or expired',
      );
    }

    // Only offered tools should come back, but a model can name any.
    if (!canUseTool(dto.name, ctx.permissions)) {
      return { error: "This person's role doesn't include this data." };
    }

    return this.tools.runTool(dto.name, dto.args ?? {}, {
      companyId: ctx.companyId,
      storeId: ctx.storeId,
      channel: ctx.channel,
      permissions: ctx.permissions,
      userId: ctx.userId,
      turnId: ctx.turnId,
    });
  }
}
