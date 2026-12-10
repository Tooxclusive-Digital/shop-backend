import {
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiServiceClient } from 'src/infrastructure/ai-service/ai-service.client';
import { signTurnContext } from 'src/infrastructure/ai-service/turn-context';
import {
  ACTION_TOOL_NAMES,
  ASSISTANT_TOOL_NAMES,
  allowedToolsFor,
} from './assistant-tool-access';
import { defaultId } from 'src/infrastructure/drizzle/id';
import { AssistantActionsService } from '../actions/assistant-actions.service';
import type { ActionCard } from '../actions/action.types';
import {
  AssistantBookingsService,
  BOOKING_TOOLS,
} from './assistant-bookings.service';
import { runnableReportsFor } from './assistant-reports';
import { AssistantLogService } from './assistant-log.service';
import {
  AssistantContextService,
  type AssistantPerson,
  type AssistantStoreContext,
} from './assistant-context.service';
import {
  AssistantSessionService,
  CONTINUE_WITHIN_HOURS,
  HISTORY_PAIRS_FOR_MODEL,
  type AssistantSession,
} from './assistant-session.service';
import { LoggedToolCall } from '../input/assistant-log.type';
import { ChatTurn } from '../input/chat-turn.type';
import { PageContext } from '../input/page-context.type';

const UNAVAILABLE =
  'The AI Assistant is not available right now. Try again shortly.';

type TurnDone = { reply: string; toolCalls: LoggedToolCall[]; model: string };

/** Which chat a turn belongs to, and who is asking from where. */
export type ChatChoice = {
  /** Carry on this chat: the person's own, from the last 90 days. */
  sessionId?: string;
  /**
   * Start a new chat. With neither, the latest chat from the last 24 hours
   * carries on: what a client that doesn't know about chats (the app) gets,
   * as it did with the old 24-hour history.
   */
  newSession?: boolean;
  /** Who is asking: named in the assistant's context. */
  person?: AssistantPerson;
  /** The location the admin is showing, if one is picked. */
  locationId?: string;
  /**
   * The client shows change cards with Confirm. The web admin always does;
   * the app does from 2.0.2 and says so here, keeping `channel: 'mobile'`
   * for its own how-to answers.
   */
  cards?: boolean;
};

/**
 * The staff AI Assistant (was Zuri). The model and its tool-calling loop
 * run in shop-ai (POST /assistant/chat). This side keeps what belongs to
 * the person and the data:
 * - which tools their role may use and the rated good examples, sent with
 *   each turn, with the chat's earlier turns;
 * - a signed turn context (company, store, person, permissions) that
 *   shop-ai carries back when it runs a tool (InternalAssistantController);
 * - the chats themselves (AssistantSessionService) and the log of every
 *   turn, written once the turn is done.
 */
@Injectable()
export class AssistantChatService {
  private readonly logger = new Logger(AssistantChatService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly ai: AiServiceClient,
    private readonly sessions: AssistantSessionService,
    private readonly log: AssistantLogService,
    private readonly context: AssistantContextService,
    private readonly bookings: AssistantBookingsService,
    private readonly actions: AssistantActionsService,
  ) {}

  // The business, store, locations, date and person for this turn. A
  // failure here never fails the turn: the assistant just knows less.
  private async contextFor(
    companyId: string,
    storeId: string,
    choice: ChatChoice,
  ): Promise<AssistantStoreContext | undefined> {
    if (!choice.person) return undefined;
    try {
      return await this.context.forTurn(
        companyId,
        storeId,
        choice.person,
        choice.locationId,
      );
    } catch (err) {
      this.logger.warn(
        `Could not build the store context: ${err instanceof Error ? err.message : err}`,
      );
      return undefined;
    }
  }

  /** For clients that don't know about chats: the latest chat's turns, if
   * it had one in the last 24 hours. */
  async getHistory(
    companyId: string,
    storeId: string,
    userId: string,
  ): Promise<ChatTurn[]> {
    const latest = await this.sessions.latest(
      companyId,
      storeId,
      userId,
      CONTINUE_WITHIN_HOURS,
    );
    // With its cards, as a saved chat comes: the app (2.0.2) shows them.
    return latest ? this.withCards(await this.sessions.turns(latest.id)) : [];
  }

  /** This person's chats in this store, newest first. */
  async listChats(companyId: string, storeId: string, userId: string) {
    const chats = await this.sessions.list(companyId, storeId, userId);
    return chats.map(({ id, title, updatedAt }) => ({ id, title, updatedAt }));
  }

  /** One chat with its turns. */
  async getChat(
    companyId: string,
    storeId: string,
    userId: string,
    sessionId: string,
  ) {
    const chat = await this.sessions.find(
      companyId,
      storeId,
      userId,
      sessionId,
    );
    if (!chat) throw new NotFoundException('This chat is no longer available.');
    return {
      id: chat.id,
      title: chat.title,
      updatedAt: chat.updatedAt,
      turns: await this.withCards(await this.sessions.turns(chat.id)),
    };
  }

  // The change cards under each reply, as they stand now.
  private async withCards(turns: ChatTurn[]): Promise<ChatTurn[]> {
    const logIds = turns.flatMap((t) =>
      t.role === 'assistant' && t.logId ? [t.logId] : [],
    );
    const cards = await this.actions.cardsForLogs(logIds).catch(() => null);
    if (!cards?.size) return turns;
    return turns.map((t) =>
      t.logId && cards.has(t.logId) ? { ...t, actions: cards.get(t.logId) } : t,
    );
  }

  // For the model: what became of the cards it proposed earlier, so it
  // never takes a card it made for a change that happened.
  private static withCardOutcomes(turns: ChatTurn[]) {
    const outcome: Record<string, string> = {
      pending:
        'waiting for the merchant to press Confirm; nothing has changed yet',
      running: 'being made right now',
      confirmed: 'confirmed by the merchant, so the change was made',
      cancelled: 'cancelled by the merchant; nothing changed',
      expired: 'expired before the merchant confirmed it; nothing changed',
      failed: 'failed when the merchant confirmed it; nothing changed',
      // (A batch that stopped part-way is confirmed with a notice instead.)
      undoing: 'being undone right now',
      undone:
        'confirmed and made, then undone by the merchant, so it is back as it was',
    };
    return turns.map((t) =>
      t.actions?.length
        ? {
            role: t.role,
            content: `${t.content}\n\n${t.actions
              .map((a) => {
                // The record's page, so a later "give me the link" has it.
                const link = a.preview?.rows?.find((r) => r.href)?.href;
                return `[Change card "${a.title}": ${outcome[a.status] ?? a.status}${a.error ? ` (${a.error})` : ''}${link ? ` · link: ${link}` : ''}]`;
              })
              .join('\n')}`,
          }
        : { role: t.role, content: t.content },
    );
  }

  private async existingChat(
    companyId: string,
    storeId: string,
    userId: string,
    choice: ChatChoice,
  ): Promise<AssistantSession | null> {
    if (choice.sessionId) {
      const found = await this.sessions.find(
        companyId,
        storeId,
        userId,
        choice.sessionId,
      );
      if (!found) {
        throw new NotFoundException('This chat is no longer available.');
      }
      return found;
    }
    if (choice.newSession) return null;
    return this.sessions.latest(
      companyId,
      storeId,
      userId,
      CONTINUE_WITHIN_HOURS,
    );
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
    existing: AssistantSession | null,
    choice: ChatChoice,
  ): Promise<{
    events: AsyncGenerator<Record<string, unknown>>;
    turnId: string;
  }> {
    const key = this.config.get<string>('AI_SERVICE_KEY');
    if (!key) {
      this.logger.error('AI_SERVICE_KEY is not set');
      throw new ServiceUnavailableException(UNAVAILABLE);
    }

    // What this person's role may see; "limited" (no good examples, which
    // hold real figures) goes by the role alone.
    const permitted = allowedToolsFor(permissions);
    const limited = ASSISTANT_TOOL_NAMES.some(
      (name) => !permitted.includes(name),
    );
    // The Bookings tools only where the store takes bookings, as its
    // Bookings pages only show there.
    const bookings = await this.bookings.takesBookings({ companyId, storeId });
    // Changes come back as cards with Confirm: the web admin shows them,
    // and the app from 2.0.2 (it sends `cards`). Older apps get the
    // reading tools only.
    const showsCards = channel === 'web' || choice.cards === true;
    const allowedTools = permitted.filter(
      (name) =>
        (bookings || !BOOKING_TOOLS.has(name)) &&
        (showsCards || !ACTION_TOOL_NAMES.includes(name)),
    );

    // Good examples are real past replies with real figures in them, so
    // they only go to someone who can see those figures anyway.
    const [priorTurns, goodExamples, storeContext] = await Promise.all([
      existing
        ? this.sessions
            .turns(existing.id, HISTORY_PAIRS_FOR_MODEL)
            .then((turns) => this.withCards(turns))
        : [],
      limited ? [] : this.log.getGoodExamples(companyId),
      this.contextFor(companyId, storeId, choice),
    ]);

    const turnId = defaultId();
    const events = this.ai.stream('/assistant/chat', {
      message: userMessage,
      history: AssistantChatService.withCardOutcomes(priorTurns),
      // Which tools this person may use; shop-ai has their definitions
      // (assistant.tools.ts there) and the how-to guides, and lists these
      // reports in run_report.
      allowedTools,
      // The admin on the web, or the app: how-to guides differ between them.
      channel,
      reports: runnableReportsFor(permissions).map(
        ({ key, kind, title, description }) => ({
          key,
          kind,
          title,
          description,
        }),
      ),
      limited,
      goodExamples,
      ...(pageContext ? { pageContext } : {}),
      ...(storeContext ? { storeContext } : {}),
      // companyId/storeId always come from the authenticated request, never
      // from the model: tools run with exactly these.
      turnContext: signTurnContext(
        { companyId, storeId, userId, channel, permissions, turnId },
        key,
      ),
      stream,
    });
    return { events, turnId };
  }

  /** The `done` event's payload, or null if this event isn't it. */
  private static doneOf(event: Record<string, unknown>): TurnDone | null {
    const done = event.done as TurnDone | undefined;
    return done && typeof done.reply === 'string' ? done : null;
  }

  // Saves the turn to its chat, starting the chat now if it's new, so a
  // turn that failed leaves no empty chat behind. Returns the logId, for
  // thumbs up/down, and the chat. A saving error never fails the reply.
  private async finish(
    companyId: string,
    storeId: string,
    userId: string,
    userMessage: string,
    done: TurnDone,
    startedAt: number,
    existing: AssistantSession | null,
    turnId: string,
  ): Promise<{
    logId: string | null;
    sessionId: string | null;
    actions: ActionCard[];
  }> {
    let sessionId = existing?.id ?? null;
    if (!sessionId) {
      try {
        sessionId = (
          await this.sessions.create(companyId, storeId, userId, userMessage)
        ).id;
      } catch (err) {
        this.logger.warn(
          `Could not start a chat: ${err instanceof Error ? err.message : err}`,
        );
      }
    }

    const logId = await this.log.log({
      companyId,
      storeId,
      userId,
      sessionId,
      userMessage,
      assistantReply: done.reply,
      toolCalls: done.toolCalls?.length ? done.toolCalls : null,
      model: done.model,
      latencyMs: Date.now() - startedAt,
    });

    if (existing) {
      await this.sessions
        .touch(existing.id)
        .catch((err) =>
          this.logger.warn(
            `Could not update the chat: ${err instanceof Error ? err.message : err}`,
          ),
        );
    }

    // The changes this turn proposed, filed under its log and shown as
    // cards under the reply.
    const actions = await this.actions
      .attachToLog(turnId, companyId, userId, logId)
      .catch((err) => {
        this.logger.warn(
          `Could not attach the turn's changes: ${err instanceof Error ? err.message : err}`,
        );
        return [] as ActionCard[];
      });

    return { logId, sessionId, actions };
  }

  async chat(
    companyId: string,
    storeId: string,
    userId: string,
    permissions: string[],
    userMessage: string,
    channel: 'web' | 'mobile' = 'web',
    pageContext?: PageContext,
    choice: ChatChoice = {},
  ): Promise<{
    message: string;
    logId: string | null;
    sessionId: string | null;
    actions: ActionCard[];
  }> {
    const startedAt = Date.now();
    const existing = await this.existingChat(
      companyId,
      storeId,
      userId,
      choice,
    );
    const { events, turnId } = await this.startTurn(
      companyId,
      storeId,
      userId,
      permissions,
      userMessage,
      channel,
      pageContext,
      false,
      existing,
      choice,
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

    const saved = await this.finish(
      companyId,
      storeId,
      userId,
      userMessage,
      done,
      startedAt,
      existing,
      turnId,
    );
    return { message: done.reply, ...saved };
  }

  // The FINAL answer streams token by token. logId and sessionId come as
  // the last event (after any correctedMessage), so the client only
  // attaches the feedback buttons, and files a new chat, once the answer is
  // complete.
  async *chatStream(
    companyId: string,
    storeId: string,
    userId: string,
    permissions: string[],
    userMessage: string,
    channel: 'web' | 'mobile' = 'web',
    pageContext?: PageContext,
    choice: ChatChoice = {},
  ): AsyncGenerator<{
    token?: string;
    correctedMessage?: string;
    logId?: string | null;
    sessionId?: string | null;
    actions?: ActionCard[];
  }> {
    const startedAt = Date.now();
    const existing = await this.existingChat(
      companyId,
      storeId,
      userId,
      choice,
    );
    const { events, turnId } = await this.startTurn(
      companyId,
      storeId,
      userId,
      permissions,
      userMessage,
      channel,
      pageContext,
      true,
      existing,
      choice,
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

    yield await this.finish(
      companyId,
      storeId,
      userId,
      userMessage,
      done,
      startedAt,
      existing,
      turnId,
    );
  }

  // Called by the feedback endpoint. The rating lives on the turn's log,
  // which is where a chat's turns are read from.
  async rateMessage(
    companyId: string,
    logId: string,
    rating: 'good' | 'bad',
  ): Promise<boolean> {
    return this.log.rate(companyId, logId, rating);
  }
}
