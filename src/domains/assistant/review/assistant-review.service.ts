import { Inject, Injectable } from '@nestjs/common';
import { and, asc, gte, inArray, lt } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  assistantActions,
  assistantLogs,
  stores,
  users,
} from 'src/infrastructure/drizzle/schema';
import {
  CardCounts,
  Flag,
  NEXT_WITHIN_MS,
  ReviewCard,
  ReviewToolCall,
  ReviewTurn,
  bySeverity,
  countCards,
  flagsFor,
} from './assistant-review.rules';

export type FlaggedTurn = ReviewTurn & { flags: Flag[] };

export type AssistantReview = {
  since: Date;
  until: Date;
  /** Every turn in the window, across all companies. */
  turns: number;
  flagged: FlaggedTurn[];
  cards: CardCounts[];
};

/** Turns read in one review: far above a day's use today. */
const MAX_TURNS = 5000;

/**
 * Yesterday's AI Assistant turns, read for the nightly review: the ones the
 * rules flag (assistant-review.rules.ts), and what became of every card.
 * Reads only; no AI.
 */
@Injectable()
export class AssistantReviewService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  async collect(since: Date, until: Date): Promise<AssistantReview> {
    // The window, and a little after it for the merchant's next message.
    const logs = await this.db
      .select({
        id: assistantLogs.id,
        createdAt: assistantLogs.createdAt,
        sessionId: assistantLogs.sessionId,
        storeId: assistantLogs.storeId,
        userId: assistantLogs.userId,
        question: assistantLogs.userMessage,
        reply: assistantLogs.assistantReply,
        toolCalls: assistantLogs.toolCalls,
        rating: assistantLogs.rating,
      })
      .from(assistantLogs)
      .where(
        and(
          gte(assistantLogs.createdAt, since),
          lt(
            assistantLogs.createdAt,
            new Date(until.getTime() + NEXT_WITHIN_MS),
          ),
        ),
      )
      .orderBy(asc(assistantLogs.createdAt))
      .limit(MAX_TURNS)
      .execute();

    const cards = await this.db
      .select({
        logId: assistantActions.assistantLogId,
        kind: assistantActions.kind,
        title: assistantActions.title,
        status: assistantActions.status,
        error: assistantActions.error,
        expiresAt: assistantActions.expiresAt,
      })
      .from(assistantActions)
      .where(
        and(
          gte(assistantActions.createdAt, since),
          lt(assistantActions.createdAt, until),
        ),
      )
      .execute();
    const now = Date.now();
    const asReviewed = cards.map((c) => ({
      ...c,
      status:
        c.status === 'pending' && c.expiresAt.getTime() <= now
          ? 'expired'
          : c.status,
    }));

    const storeIds = [...new Set(logs.map((l) => l.storeId).filter(Boolean))];
    const userIds = [...new Set(logs.map((l) => l.userId).filter(Boolean))];
    const storeNames = new Map(
      (storeIds.length
        ? await this.db
            .select({ id: stores.id, name: stores.name })
            .from(stores)
            .where(inArray(stores.id, storeIds as string[]))
            .execute()
        : []
      ).map((s) => [s.id, s.name]),
    );
    const people = new Map(
      (userIds.length
        ? await this.db
            .select({
              id: users.id,
              firstName: users.firstName,
              lastName: users.lastName,
              email: users.email,
            })
            .from(users)
            .where(inArray(users.id, userIds as string[]))
            .execute()
        : []
      ).map((u) => [
        u.id,
        [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email,
      ]),
    );

    const inWindow = logs.filter((l) => l.createdAt < until);
    const flagged: FlaggedTurn[] = [];
    for (const l of inWindow) {
      const next = l.sessionId
        ? logs.find(
            (n) =>
              n.sessionId === l.sessionId &&
              n.createdAt > l.createdAt &&
              n.createdAt.getTime() - l.createdAt.getTime() <= NEXT_WITHIN_MS,
          )
        : undefined;
      const turn: ReviewTurn = {
        logId: l.id,
        createdAt: l.createdAt,
        storeName: storeNames.get(l.storeId ?? '') ?? 'Unknown store',
        personName: people.get(l.userId ?? '') ?? 'Someone',
        question: l.question ?? '',
        reply: l.reply ?? '',
        toolCalls: (Array.isArray(l.toolCalls)
          ? l.toolCalls
          : []) as ReviewToolCall[],
        rating: l.rating ?? null,
        cards: asReviewed
          .filter((c) => c.logId === l.id)
          .map(
            (c): ReviewCard => ({
              kind: c.kind,
              title: c.title,
              status: c.status,
              error: c.error ?? null,
            }),
          ),
        next: next?.question ?? null,
      };
      const flags = flagsFor(turn);
      if (flags.length) flagged.push({ ...turn, flags });
    }

    return {
      since,
      until,
      turns: inWindow.length,
      flagged: bySeverity(flagged),
      cards: countCards(asReviewed),
    };
  }
}
