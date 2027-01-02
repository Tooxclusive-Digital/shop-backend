import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { whereAmI } from '../where-am-i';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { and, eq, gte, ne, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { agentLogs, customers } from 'src/infrastructure/drizzle/schema';
import { AiServiceClient } from 'src/infrastructure/ai-service/ai-service.client';
import { signConversationContext } from 'src/infrastructure/ai-service/conversation-context';
import { StoresService } from 'src/domains/commerce/stores/stores.service';
import { CreditService } from 'src/domains/subscriptions/credits/credits.service';
import { CompanySubscriptionsService } from 'src/domains/subscriptions/services/company-subscriptions.service';
import { isSubscriptionUsable } from 'src/domains/subscriptions/subscription-status.util';
import {
  ConversationsService,
  type Conversation,
  type ConversationMessage,
} from 'src/domains/inbox/conversations.service';
import { messageForAgent, wasUnsent } from 'src/domains/inbox/attachments';
import { unanswered } from 'src/domains/inbox/unanswered';
import { canReply } from 'src/domains/inbox/reply-window';
import type { AgentChannel, AgentSettings } from '../input/agent-settings.type';
import { AgentSettingsService } from './agent-settings.service';
import { AgentCartService } from './agent-cart.service';
import { handoverKindFor } from './agent-try.service';
import { allowedAgentTools } from '../agent-tool-names';
import { loadShop, turnBody, type AgentTurnResult } from './agent-turn';

export const AGENT_QUEUE = 'agentQueue';

/**
 * What one AI reply costs, from the company's credits (Tyler, 2026-11-17:
 * every paid plan, metered by credits): 10, the same as AI writing (Tyler,
 * 2026-11-18). Rule replies (greetings, thanks) are free.
 */
export const AGENT_REPLY_CREDITS = 10;

// A short pause before answering, so a customer typing in bursts gets one
// reply to all of it. Short: the model takes 2-3 seconds on top.
const REPLY_DELAY_MS = 1000;
// The messages the agent sees of the chat before the customer's latest.
const HISTORY = 20;
// One reply at a time per chat; a reply never takes this long.
const LOCK_MS = 60_000;

/**
 * The agent answering real customers, on the website and Instagram. A
 * customer's message queues a reply; the reply checks the agent is live
 * (switched on for that channel, not paused, a paid plan), that the chat is
 * still the agent's, and that there are credits, then answers in live mode
 * (real carts), logs the turn and charges it. A handover passes the chat to
 * the team.
 */
@Injectable()
export class AgentLiveService {
  private readonly logger = new Logger(AgentLiveService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly settings: AgentSettingsService,
    private readonly stores: StoresService,
    private readonly ai: AiServiceClient,
    private readonly config: ConfigService,
    private readonly conversations: ConversationsService,
    private readonly credits: CreditService,
    private readonly subscriptions: CompanySubscriptionsService,
    private readonly chatCart: AgentCartService,
    @InjectQueue(AGENT_QUEUE) private readonly queue: Queue,
  ) {}

  /**
   * The agent, when it answers the store's customers on this channel right
   * now: set up, switched on for it, not paused, and on a paid plan (trials
   * count). Null otherwise: the chat still works, and the team answers.
   */
  async liveOn(
    companyId: string,
    storeId: string,
    channel: AgentChannel,
  ): Promise<AgentSettings | null> {
    const agent = await this.settings.get(companyId, storeId);
    if (!agent || agent.paused || !agent.channels.includes(channel)) {
      return null;
    }
    const sub = await this.subscriptions.getWithPlan(companyId);
    if (!isSubscriptionUsable(sub)) return null;
    const free =
      String(sub?.plan?.name ?? '').toLowerCase() === 'free' &&
      sub?.status !== 'trialing';
    return free ? null : agent;
  }

  /**
   * Whether the website shows the agent's chat: live there and able to pay
   * for a reply (credits, the store's daily limit). Without them the
   * storefront shows its WhatsApp button instead (Tyler, 2026-11-18). A
   * visitor already in an open chat keeps it, so the team's replies still
   * reach them; the agent then passes their messages to the team.
   */
  async shownOnWeb(
    companyId: string,
    storeId: string,
    { inChat }: { inChat: boolean },
  ): Promise<AgentSettings | null> {
    const agent = await this.liveOn(companyId, storeId, 'web');
    if (!agent || inChat) return agent;
    return (await this.creditProblem(companyId, storeId, agent)) ? null : agent;
  }

  /** Queues a reply to a customer's message, after a pause for more typing. */
  async queueReply(conversationId: string, messageId: string) {
    await this.queue.add(
      'reply',
      { conversationId },
      {
        jobId: `reply-${messageId}`,
        delay: REPLY_DELAY_MS,
        removeOnComplete: true,
        removeOnFail: 100,
      },
    );
  }

  /**
   * Answers whatever the customer has said that nobody has answered. One
   * reply at a time per chat: a second job waits its turn, then answers
   * what came in meanwhile, if anything did.
   */
  async respond(conversationId: string) {
    // The queue's own Redis connection: SET NX with an expiry is the lock.
    const redis = (await this.queue.client) as unknown as {
      set(...args: Array<string | number>): Promise<string | null>;
      del(key: string): Promise<number>;
    };
    const lock = `agent:reply:${conversationId}`;
    const locked = await redis.set(lock, '1', 'PX', LOCK_MS, 'NX');
    if (!locked) {
      await this.queue.add(
        'reply',
        { conversationId },
        {
          jobId: `reply-${conversationId}-${Date.now()}`,
          delay: REPLY_DELAY_MS,
          removeOnComplete: true,
          removeOnFail: 100,
        },
      );
      return;
    }
    try {
      await this.reply(conversationId);
    } finally {
      await redis.del(lock);
    }
  }

  private async reply(conversationId: string) {
    const conversation = await this.conversations.get(conversationId);
    if (conversation.status !== 'open' || conversation.handledBy !== 'agent') {
      return;
    }
    const recent = await this.conversations.recentMessages(
      conversationId,
      HISTORY + 10,
    );
    const pending = unanswered(recent);
    if (!pending.length) return;

    const { companyId, storeId } = conversation;
    const channel = conversation.channel as AgentChannel;
    const agent = await this.liveOn(companyId, storeId, channel);
    if (!agent && channel !== 'web') {
      // Instagram brings in every DM the shop gets, whether the agent is
      // on there or not. So nothing's wrong: it waits in Needs you, and
      // nobody is alerted.
      await this.conversations.leaveToTeam(conversationId);
      return;
    }
    if (!agent) {
      // Not answering here (paused, off for the website, not on the plan):
      // the chat goes to the team, which is told, instead of waiting on a
      // reply that never comes. Nothing to the customer: a merchant who
      // paused it may be answering themselves.
      await this.conversations.handOver(
        conversation,
        await this.whyNotAnswering(companyId, storeId),
        'needs_person',
      );
      return;
    }

    // Instagram's 24 hours are up (the team handed the chat back late):
    // there's no way to reply until the customer writes again.
    if (!canReply(conversation)) return;

    const short = await this.creditProblem(companyId, storeId, agent);
    if (short) {
      await this.passToTeam(conversation, agent, short);
      return;
    }

    const key = this.config.get<string>('AI_SERVICE_KEY');
    if (!key) {
      // A server set-up problem, not the customer's: they still hear back.
      this.logger.error(
        `AI_SERVICE_KEY is not set on ${whereAmI()}: the chat goes to the team unanswered`,
      );
      await this.passToTeam(
        conversation,
        agent,
        'The assistant is not set up on the server.',
      );
      return;
    }

    const scope = {
      companyId,
      storeId,
      conversationId,
      customerId: conversation.customerId,
      mode: 'live' as const,
    };
    const [shop, customer, cart] = await Promise.all([
      loadShop(this.db, this.stores, companyId, storeId),
      conversation.customerId
        ? this.customerName(companyId, conversation.customerId)
        : null,
      this.chatCart.lines(scope),
    ]);
    const message = pending.map(messageForAgent).join('\n');
    const started = Date.now();
    let result: AgentTurnResult;
    try {
      result = await this.ai.post<AgentTurnResult>(
        '/agent/turn',
        turnBody({
          agent,
          shop,
          message,
          history: historyOf(recent.filter((m) => !pending.includes(m))),
          customer: {
            signedIn: !!conversation.customerId,
            firstName: customer?.firstName ?? null,
          },
          cart,
          channel: channel === 'instagram' ? 'instagram' : 'web',
          conversationContext: signConversationContext(
            { ...scope, tools: allowedAgentTools(agent, shop.offer) },
            key,
          ),
        }),
        'The assistant is not available right now.',
      );
    } catch (err) {
      this.logger.warn(
        `Agent reply failed for ${conversationId}: ${(err as Error).message}`,
      );
      await this.passToTeam(
        conversation,
        agent,
        'The assistant was unavailable.',
      );
      return;
    }
    const latencyMs = Date.now() - started;
    const kind = handoverKindFor(result);

    const [log] = await this.db
      .insert(agentLogs)
      .values({
        companyId,
        storeId,
        conversationId,
        channel: conversation.channel,
        userId: null,
        customerId: conversation.customerId,
        customerMessage: message,
        agentReply: result.reply,
        toolCalls: result.toolCalls.length ? result.toolCalls : null,
        handoverReason: result.handover?.reason ?? null,
        handoverKind: kind,
        model: result.model ?? 'rule',
        latencyMs,
      })
      .returning({ id: agentLogs.id });

    if (result.answeredBy === 'model') {
      try {
        await this.credits.debit(
          companyId,
          AGENT_REPLY_CREDITS,
          'ai',
          'agent_reply',
          log.id,
        );
      } catch (err) {
        // The reply is sent either way; the next one checks the balance.
        this.logger.warn(
          `Agent reply not charged for ${conversationId}: ${(err as Error).message}`,
        );
      }
    }

    await this.conversations.addMessage(conversation, {
      author: 'agent',
      body: result.reply,
      agentLogId: log.id,
    });
    if (result.handover) {
      await this.conversations.handOver(
        conversation,
        result.handover.reason,
        kind ?? 'needs_person',
      );
    }
    // Only what this reply read. Last, as a reply whose messages aren't
    // marked answers everything before it: at worst one is missed, and
    // never answered or charged twice.
    await this.conversations.markAnswered(
      pending.map((m) => m.id),
      log.id,
    );
  }

  /**
   * Why the agent can't spend on a reply, or null: out of credits, or over
   * the store's daily limit.
   */
  private async creditProblem(
    companyId: string,
    storeId: string,
    agent: AgentSettings,
  ): Promise<string | null> {
    const { balance } = await this.credits.getBalance(companyId);
    if (Number(balance) < AGENT_REPLY_CREDITS) {
      return 'Out of AI credits.';
    }
    if (agent.dailyCreditLimit == null) return null;
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const [row] = await this.db
      .select({ n: sql<number>`count(*)` })
      .from(agentLogs)
      .where(
        and(
          eq(agentLogs.companyId, companyId),
          eq(agentLogs.storeId, storeId),
          ne(agentLogs.channel, 'try'),
          ne(agentLogs.model, 'rule'),
          gte(agentLogs.createdAt, startOfDay),
        ),
      );
    const spent = Number(row?.n ?? 0) * AGENT_REPLY_CREDITS;
    return spent + AGENT_REPLY_CREDITS > agent.dailyCreditLimit
      ? 'Over the daily AI credit limit.'
      : null;
  }

  /** Why the agent isn't answering a store's chats, for the team. */
  private async whyNotAnswering(companyId: string, storeId: string) {
    const agent = await this.settings.get(companyId, storeId);
    if (!agent) return "The assistant isn't set up.";
    const name = agent.name || 'The assistant';
    if (agent.paused) return `${name} is paused.`;
    if (!agent.channels.includes('web')) {
      return `${name} is switched off for the website.`;
    }
    return `${name} isn't on the plan.`;
  }

  /**
   * The agent can't answer (no credits, or it's unavailable): the customer
   * is told someone will reply, and the chat waits for the team. Never a
   * silent chat.
   */
  private async passToTeam(
    conversation: Conversation,
    agent: AgentSettings,
    reason: string,
  ) {
    await this.conversations.addMessage(conversation, {
      author: 'agent',
      body: `Thanks for your message. I've passed it to ${agent.ownerReference || 'the team'}, and someone will reply here soon.`,
    });
    await this.conversations.handOver(conversation, reason, 'needs_person');
  }

  private async customerName(companyId: string, customerId: string) {
    const [row] = await this.db
      .select({ firstName: customers.firstName })
      .from(customers)
      .where(
        and(eq(customers.id, customerId), eq(customers.companyId, companyId)),
      )
      .limit(1);
    return row ?? null;
  }
}

/**
 * The chat so far as the model sees it: the customer's messages, and every
 * reply to them (the agent's and the team's, both the shop speaking). The
 * team's are marked, so the agent says who it is when it takes over from a
 * person on Instagram.
 */
export function historyOf(messages: ConversationMessage[]) {
  return messages
    .filter((m) => m.direction === 'in' || m.direction === 'out')
    .filter((m) => !wasUnsent(m))
    .slice(-HISTORY)
    .map((m) => ({
      role: m.direction === 'in' ? ('user' as const) : ('assistant' as const),
      content: messageForAgent(m),
      ...(m.author === 'staff' ? { by: 'team' as const } : {}),
    }));
}
