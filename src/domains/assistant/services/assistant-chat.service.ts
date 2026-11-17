import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiServiceClient } from 'src/infrastructure/ai-service/ai-service.client';
import { signTurnContext } from 'src/infrastructure/ai-service/turn-context';
import { ASSISTANT_TOOL_SCHEMAS } from './assistant-tools.service';
import { toolsFor } from './assistant-tool-access';
import { AssistantHistoryService } from './assistant-history.service';
import { AssistantLogService } from './assistant-log.service';
import { LoggedToolCall } from '../input/assistant-log.type';
import { ChatTurn } from '../input/chat-turn.type';
import { PageContext } from '../input/page-context.type';

const UNAVAILABLE =
  'The AI Assistant is not available right now. Try again shortly.';

type TurnDone = { reply: string; toolCalls: LoggedToolCall[]; model: string };

/**
 * The staff AI Assistant (was Zuri). The model and its tool-calling loop
 * moved to shop-ai on 2026-11-16 (POST /assistant/chat). This side keeps
 * what belongs to the person and the data:
 * - which tools their role may use, their history and the rated good
 *   examples, sent with each turn;
 * - a signed turn context (company, store, person, permissions) that
 *   shop-ai carries back when it runs a tool (InternalAssistantController);
 * - the durable log, the history and the ratings, written once the turn is
 *   done.
 * The admin and the app see the same endpoints and stream events as before.
 */
@Injectable()
export class AssistantChatService {
  private readonly logger = new Logger(AssistantChatService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly ai: AiServiceClient,
    private readonly history: AssistantHistoryService,
    private readonly log: AssistantLogService,
  ) {}

  async getHistory(
    companyId: string,
    storeId: string,
    userId: string,
  ): Promise<ChatTurn[]> {
    return this.history.get(companyId, storeId, userId);
  }

  /** Starts a turn on shop-ai and returns its event stream. */
  private async startTurn(
    companyId: string,
    storeId: string,
    userId: string,
    permissions: string[],
    userMessage: string,
    channel: 'web' | 'mobile',
    pageContext: PageContext | undefined,
    stream: boolean,
  ): Promise<AsyncGenerator<Record<string, unknown>>> {
    const key = this.config.get<string>('AI_SERVICE_KEY');
    if (!key) {
      this.logger.error('AI_SERVICE_KEY is not set');
      throw new ServiceUnavailableException(UNAVAILABLE);
    }

    const tools = toolsFor(permissions);
    const limited = tools.length < ASSISTANT_TOOL_SCHEMAS.length;

    // Good examples are real past replies with real figures in them, so
    // they only go to someone who can see those figures anyway.
    const [priorTurns, goodExamples] = await Promise.all([
      this.history.get(companyId, storeId, userId),
      limited ? [] : this.log.getGoodExamples(companyId),
    ]);

    return this.ai.stream('/assistant/chat', {
      message: userMessage,
      history: priorTurns.map((t) => ({ role: t.role, content: t.content })),
      tools,
      limited,
      goodExamples,
      ...(pageContext ? { pageContext } : {}),
      // companyId/storeId always come from the authenticated request, never
      // from the model: tools run with exactly these.
      turnContext: signTurnContext(
        { companyId, storeId, userId, channel, permissions },
        key,
      ),
      stream,
    });
  }

  /** The `done` event's payload, or a 503 if the turn ended without one. */
  private static doneOf(event: Record<string, unknown>): TurnDone | null {
    const done = event.done as TurnDone | undefined;
    return done && typeof done.reply === 'string' ? done : null;
  }

  // Returns the logId so the client can attach thumbs up/down to this exact
  // turn. Null if logging failed: a logging error never fails the reply.
  private async finish(
    companyId: string,
    storeId: string,
    userId: string,
    userMessage: string,
    done: TurnDone,
    startedAt: number,
  ): Promise<string | null> {
    const logId = await this.log.log({
      companyId,
      storeId,
      userId,
      userMessage,
      assistantReply: done.reply,
      toolCalls: done.toolCalls?.length ? done.toolCalls : null,
      model: done.model,
      latencyMs: Date.now() - startedAt,
    });

    await this.history.append(companyId, storeId, userId, [
      { role: 'user', content: userMessage },
      { role: 'assistant', content: done.reply, logId },
    ]);

    return logId;
  }

  async chat(
    companyId: string,
    storeId: string,
    userId: string,
    permissions: string[],
    userMessage: string,
    channel: 'web' | 'mobile' = 'web',
    pageContext?: PageContext,
  ): Promise<{ message: string; logId: string | null }> {
    const startedAt = Date.now();
    const events = await this.startTurn(
      companyId,
      storeId,
      userId,
      permissions,
      userMessage,
      channel,
      pageContext,
      false,
    );

    let done: TurnDone | null = null;
    for await (const event of events) {
      if (event.error) {
        this.logger.error(`shop-ai turn failed: ${String(event.error)}`);
        throw new ServiceUnavailableException(UNAVAILABLE);
      }
      done = AssistantChatService.doneOf(event) ?? done;
    }
    if (!done) throw new ServiceUnavailableException(UNAVAILABLE);

    const logId = await this.finish(
      companyId,
      storeId,
      userId,
      userMessage,
      done,
      startedAt,
    );
    return { message: done.reply, logId };
  }

  // The FINAL answer streams token by token. logId comes as its own last
  // event (after any correctedMessage), so the client only attaches the
  // feedback buttons once it has the final text.
  async *chatStream(
    companyId: string,
    storeId: string,
    userId: string,
    permissions: string[],
    userMessage: string,
    channel: 'web' | 'mobile' = 'web',
    pageContext?: PageContext,
  ): AsyncGenerator<{
    token?: string;
    correctedMessage?: string;
    logId?: string | null;
  }> {
    const startedAt = Date.now();
    const events = await this.startTurn(
      companyId,
      storeId,
      userId,
      permissions,
      userMessage,
      channel,
      pageContext,
      true,
    );

    let done: TurnDone | null = null;
    for await (const event of events) {
      if (event.error) {
        this.logger.error(`shop-ai turn failed: ${String(event.error)}`);
        throw new ServiceUnavailableException(UNAVAILABLE);
      }
      if (typeof event.token === 'string') {
        yield { token: event.token };
      } else if (typeof event.correctedMessage === 'string') {
        yield { correctedMessage: event.correctedMessage };
      } else {
        done = AssistantChatService.doneOf(event) ?? done;
      }
    }
    if (!done) throw new ServiceUnavailableException(UNAVAILABLE);

    const logId = await this.finish(
      companyId,
      storeId,
      userId,
      userMessage,
      done,
      startedAt,
    );
    yield { logId };
  }

  // Called by the feedback endpoint. Thin passthrough so the controller
  // doesn't need to talk to AssistantLogService directly.
  async rateMessage(
    companyId: string,
    storeId: string,
    userId: string,
    logId: string,
    rating: 'good' | 'bad',
  ): Promise<boolean> {
    const ok = await this.log.rate(companyId, logId, rating);
    if (ok) {
      await this.history.updateFeedback(
        companyId,
        storeId,
        userId,
        logId,
        rating,
      );
    }
    return ok;
  }
}
