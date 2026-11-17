import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, lt } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  assistantLogs,
  assistantSessions,
} from 'src/infrastructure/drizzle/schema';
import type { ChatTurn } from '../input/chat-turn.type';

/** Chats idle this long are deleted, and drop off the list before then. */
export const KEEP_CHATS_DAYS = 90;
/** A client that doesn't pick a chat (the app) carries on one this recent,
 * as the 24-hour history it used to read did. */
export const CONTINUE_WITHIN_HOURS = 24;
/** Question-and-answer pairs sent to the model as the conversation so far,
 * as many as the old history kept. */
export const HISTORY_PAIRS_FOR_MODEL = 20;
const TITLE_MAX_LENGTH = 100;
const LIST_LIMIT = 100;
const TURNS_LIMIT = 200;

export type AssistantSession = {
  id: string;
  title: string;
  createdAt: Date;
  updatedAt: Date;
};

/** The first question, on one line, cut at a word near 100 characters. */
export function titleFrom(question: string): string {
  const flat = question.replace(/\s+/g, ' ').trim();
  if (flat.length <= TITLE_MAX_LENGTH) return flat;
  const cut = flat.slice(0, TITLE_MAX_LENGTH);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > TITLE_MAX_LENGTH / 2 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);

/**
 * AI Assistant chats: a person's conversations in one store, newest first.
 * A chat's turns are its assistant_logs rows, so the questions, answers and
 * ratings live in one place.
 */
@Injectable()
export class AssistantSessionService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  private owned(companyId: string, storeId: string, userId: string) {
    return and(
      eq(assistantSessions.companyId, companyId),
      eq(assistantSessions.storeId, storeId),
      eq(assistantSessions.userId, userId),
      gt(assistantSessions.updatedAt, daysAgo(KEEP_CHATS_DAYS)),
    );
  }

  private readonly columns = {
    id: assistantSessions.id,
    title: assistantSessions.title,
    createdAt: assistantSessions.createdAt,
    updatedAt: assistantSessions.updatedAt,
  };

  /** This person's chats in this store from the last 90 days. */
  async list(
    companyId: string,
    storeId: string,
    userId: string,
  ): Promise<AssistantSession[]> {
    return this.db
      .select(this.columns)
      .from(assistantSessions)
      .where(this.owned(companyId, storeId, userId))
      .orderBy(desc(assistantSessions.updatedAt))
      .limit(LIST_LIMIT)
      .execute();
  }

  /** One of this person's chats, or null if it isn't theirs or has expired. */
  async find(
    companyId: string,
    storeId: string,
    userId: string,
    sessionId: string,
  ): Promise<AssistantSession | null> {
    const [row] = await this.db
      .select(this.columns)
      .from(assistantSessions)
      .where(
        and(
          eq(assistantSessions.id, sessionId),
          this.owned(companyId, storeId, userId),
        ),
      )
      .limit(1)
      .execute();
    return row ?? null;
  }

  /** Their latest chat, if it had a turn within the last `hours`. */
  async latest(
    companyId: string,
    storeId: string,
    userId: string,
    hours: number,
  ): Promise<AssistantSession | null> {
    const [row] = await this.db
      .select(this.columns)
      .from(assistantSessions)
      .where(
        and(
          this.owned(companyId, storeId, userId),
          gt(assistantSessions.updatedAt, hoursAgo(hours)),
        ),
      )
      .orderBy(desc(assistantSessions.updatedAt))
      .limit(1)
      .execute();
    return row ?? null;
  }

  async create(
    companyId: string,
    storeId: string,
    userId: string,
    firstQuestion: string,
  ): Promise<AssistantSession> {
    const [row] = await this.db
      .insert(assistantSessions)
      .values({ companyId, storeId, userId, title: titleFrom(firstQuestion) })
      .returning(this.columns)
      .execute();
    return row;
  }

  /** A turn happened: the chat moves to the top, and its 90 days restart. */
  async touch(sessionId: string): Promise<void> {
    await this.db
      .update(assistantSessions)
      .set({ updatedAt: new Date() })
      .where(eq(assistantSessions.id, sessionId))
      .execute();
  }

  /**
   * The chat's turns, oldest first. With `lastPairs`, only that many of the
   * latest question-and-answer pairs (what the model is sent).
   */
  async turns(sessionId: string, lastPairs?: number): Promise<ChatTurn[]> {
    const rows = await this.db
      .select({
        id: assistantLogs.id,
        userMessage: assistantLogs.userMessage,
        assistantReply: assistantLogs.assistantReply,
        rating: assistantLogs.rating,
      })
      .from(assistantLogs)
      .where(eq(assistantLogs.sessionId, sessionId))
      .orderBy(desc(assistantLogs.createdAt))
      .limit(lastPairs ?? TURNS_LIMIT)
      .execute();

    return rows.reverse().flatMap((row): ChatTurn[] => [
      { role: 'user', content: row.userMessage },
      {
        role: 'assistant',
        content: row.assistantReply,
        logId: row.id,
        feedback:
          row.rating === 'good' || row.rating === 'bad' ? row.rating : null,
      },
    ]);
  }

  /** Deletes chats idle for more than 90 days. Their logs stay, unlinked. */
  async purgeExpired(): Promise<number> {
    const deleted = await this.db
      .delete(assistantSessions)
      .where(lt(assistantSessions.updatedAt, daysAgo(KEEP_CHATS_DAYS)))
      .returning({ id: assistantSessions.id })
      .execute();
    return deleted.length;
  }
}
