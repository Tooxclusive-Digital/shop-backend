import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, desc, eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { agentLogs, customers } from 'src/infrastructure/drizzle/schema';
import { AiServiceClient } from 'src/infrastructure/ai-service/ai-service.client';
import { signConversationContext } from 'src/infrastructure/ai-service/conversation-context';
import { StoresService } from 'src/domains/commerce/stores/stores.service';
import {
  allowedAgentTools,
  handoverKindOf,
  type AgentHandoverKind,
} from '../agent-tool-names';
import { loadShop, turnBody, type AgentTurnResult } from './agent-turn';
import { AgentSettingsService } from './agent-settings.service';
import { AgentCartService } from './agent-cart.service';

export type TryTurnInput = {
  conversationId: string;
  message: string;
  /** The customer the merchant is playing. Null or absent plays a guest. */
  customerId?: string | null;
  /** Where the customer would be writing from; the website if absent. */
  channel?: 'web' | 'instagram';
};

// The turns of a chat the model sees. Enough to follow a conversation
// about one purchase; older turns rarely matter.
const HISTORY_TURNS = 10;
const UNAVAILABLE =
  'The assistant is not available right now. Try again shortly.';

/**
 * "Try [name]" in the admin: the merchant chats with their agent as a
 * customer would, as a guest or as one of their customers. Free while
 * testing. Nothing a real customer sees is written: tools run in try mode,
 * and the turn is only logged, for the merchant's ratings and training.
 */
@Injectable()
export class AgentTryService {
  private readonly logger = new Logger(AgentTryService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly settings: AgentSettingsService,
    private readonly stores: StoresService,
    private readonly ai: AiServiceClient,
    private readonly config: ConfigService,
    private readonly chatCart: AgentCartService,
  ) {}

  async turn(
    companyId: string,
    storeId: string,
    userId: string,
    input: TryTurnInput,
  ) {
    const key = this.config.get<string>('AI_SERVICE_KEY');
    if (!key) {
      this.logger.error('AI_SERVICE_KEY is not set');
      throw new ServiceUnavailableException(UNAVAILABLE);
    }

    const agent = await this.settings.get(companyId, storeId);
    if (!agent) {
      throw new BadRequestException('Set up your assistant first.');
    }

    const customerId = input.customerId ?? null;
    const scope = {
      companyId,
      storeId,
      conversationId: input.conversationId,
      customerId,
      mode: 'try' as const,
    };
    const [customer, prior, shop, cart] = await Promise.all([
      customerId ? this.customer(companyId, customerId) : null,
      this.history(companyId, storeId, userId, input.conversationId),
      loadShop(this.db, this.stores, companyId, storeId),
      this.chatCart.lines(scope),
    ]);
    if (customerId && !customer) {
      throw new NotFoundException('Customer not found');
    }
    // One chat plays one customer, so a reply never mixes two people's
    // orders. Changing who is played starts a new chat.
    if (prior.some((t) => t.customerId !== customerId)) {
      throw new BadRequestException(
        'Start a new chat to play a different customer.',
      );
    }

    const started = Date.now();
    const result = await this.ai.post<AgentTurnResult>(
      '/agent/turn',
      turnBody({
        agent,
        shop,
        message: input.message,
        history: prior.flatMap((t) => [
          { role: 'user' as const, content: t.customerMessage },
          { role: 'assistant' as const, content: t.agentReply },
        ]),
        customer: {
          signedIn: !!customer,
          firstName: customer?.firstName ?? null,
        },
        cart,
        channel: input.channel,
        conversationContext: signConversationContext(
          { ...scope, tools: allowedAgentTools(agent, shop.offer) },
          key,
        ),
      }),
      UNAVAILABLE,
    );
    const latencyMs = Date.now() - started;

    const [log] = await this.db
      .insert(agentLogs)
      .values({
        companyId,
        storeId,
        conversationId: input.conversationId,
        channel: 'try',
        userId,
        customerId,
        customerMessage: input.message,
        agentReply: result.reply,
        toolCalls: result.toolCalls.length ? result.toolCalls : null,
        handoverReason: result.handover?.reason ?? null,
        handoverKind: handoverKindFor(result),
        model: result.model ?? 'rule',
        latencyMs,
      })
      .returning({ id: agentLogs.id });

    return {
      logId: log.id,
      reply: result.reply,
      // "What [name] looked up", for the merchant to see why it answered.
      toolCalls: result.toolCalls,
      handover: result.handover,
      optOut: result.optOut,
      answeredBy: result.answeredBy,
    };
  }

  /** Thumbs up or down on a Try reply. */
  async rate(
    companyId: string,
    storeId: string,
    userId: string,
    logId: string,
    rating: 'good' | 'bad',
  ) {
    const [row] = await this.db
      .update(agentLogs)
      .set({ rating, ratedBy: userId, ratedAt: new Date() })
      .where(
        and(
          eq(agentLogs.id, logId),
          eq(agentLogs.companyId, companyId),
          eq(agentLogs.storeId, storeId),
        ),
      )
      .returning({ id: agentLogs.id });
    if (!row) throw new NotFoundException('Reply not found');
    return { ok: true };
  }

  private async customer(companyId: string, customerId: string) {
    const [row] = await this.db
      .select({ id: customers.id, firstName: customers.firstName })
      .from(customers)
      .where(
        and(eq(customers.id, customerId), eq(customers.companyId, companyId)),
      )
      .limit(1);
    return row ?? null;
  }

  /** This person's earlier turns in the chat, oldest first. */
  private async history(
    companyId: string,
    storeId: string,
    userId: string,
    conversationId: string,
  ) {
    const rows = await this.db
      .select({
        customerMessage: agentLogs.customerMessage,
        agentReply: agentLogs.agentReply,
        customerId: agentLogs.customerId,
      })
      .from(agentLogs)
      .where(
        and(
          eq(agentLogs.companyId, companyId),
          eq(agentLogs.storeId, storeId),
          eq(agentLogs.conversationId, conversationId),
          eq(agentLogs.userId, userId),
        ),
      )
      .orderBy(desc(agentLogs.createdAt))
      .limit(HISTORY_TURNS);
    return rows.reverse();
  }
}

/**
 * Why the turn was passed to a person. The model says so when it calls
 * hand_over. A rule's handover is always a request for a person; a reply
 * that never came is a question it couldn't answer.
 */
export function handoverKindFor(
  result: Pick<AgentTurnResult, 'handover' | 'toolCalls' | 'answeredBy'>,
): AgentHandoverKind | null {
  if (!result.handover) return null;
  const call = result.toolCalls.find((c) => c.name === 'hand_over');
  if (call) return handoverKindOf(call.args?.kind);
  return result.answeredBy === 'rule' ? 'needs_person' : 'cant_answer';
}
