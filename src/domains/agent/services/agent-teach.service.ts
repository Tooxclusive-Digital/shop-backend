import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gte, inArray, isNull, or } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { agentLogs, agentSettings } from 'src/infrastructure/drizzle/schema';
import { AGENT_KNOWLEDGE_MAX } from '../input/agent-settings.type';

// How far back a question still counts, and how many rows are read to
// group them: enough for months of a busy shop's gaps.
const LOOKBACK_DAYS = 90;
const MAX_ROWS = 500;
const MAX_QUESTIONS = 20;

export type TeachQuestion = {
  /** The question as a customer last asked it. */
  question: string;
  /** How many times it was asked, written much the same way. */
  asked: number;
  /** 'cant_answer': passed to a person for want of an answer.
   *  'bad_reply': answered, but the reply was rated bad. */
  why: 'cant_answer' | 'bad_reply';
  /** The reply that was rated bad, for a bad_reply. */
  reply: string | null;
  lastAskedAt: Date;
  /** The turns this stands for, resolved together. */
  logIds: string[];
};

/**
 * Train's "Questions [name] couldn't answer": the turns it passed on for
 * want of an answer, and the replies rated bad, grouped by question. The
 * merchant answers once and the answer goes into what it should know, or
 * skips it; either way those turns leave the list.
 */
@Injectable()
export class AgentTeachService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  async questions(companyId: string, storeId: string) {
    const since = new Date(Date.now() - LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
    const rows = await this.db
      .select({
        id: agentLogs.id,
        customerMessage: agentLogs.customerMessage,
        agentReply: agentLogs.agentReply,
        handoverKind: agentLogs.handoverKind,
        rating: agentLogs.rating,
        createdAt: agentLogs.createdAt,
      })
      .from(agentLogs)
      .where(
        and(
          eq(agentLogs.companyId, companyId),
          eq(agentLogs.storeId, storeId),
          gte(agentLogs.createdAt, since),
          isNull(agentLogs.resolvedAt),
          or(
            eq(agentLogs.handoverKind, 'cant_answer'),
            eq(agentLogs.rating, 'bad'),
          ),
        ),
      )
      .orderBy(desc(agentLogs.createdAt))
      .limit(MAX_ROWS);

    const questions = groupQuestions(rows);
    return {
      total: questions.length,
      questions: questions.slice(0, MAX_QUESTIONS),
    };
  }

  /**
   * Adds the answer to what the agent should know, under the question, and
   * takes the question off the list.
   */
  async teach(
    companyId: string,
    storeId: string,
    userId: string,
    input: { logIds: string[]; question: string; answer: string },
  ) {
    const question = oneLine(input.question);
    const answer = input.answer.trim();
    if (!question || !answer) {
      throw new BadRequestException('Write the answer first.');
    }

    return this.db.transaction(async (tx) => {
      const [agent] = await tx
        .select({
          name: agentSettings.name,
          knowledge: agentSettings.knowledge,
        })
        .from(agentSettings)
        .where(
          and(
            eq(agentSettings.companyId, companyId),
            eq(agentSettings.storeId, storeId),
          ),
        )
        .limit(1)
        .for('update');
      if (!agent) {
        throw new BadRequestException('Set up your assistant first.');
      }

      const knowledge = withAnswer(agent.knowledge, question, answer);
      if (knowledge.length > AGENT_KNOWLEDGE_MAX) {
        throw new BadRequestException(
          `What ${agent.name} should know is full. Shorten it on Train, then add this answer.`,
        );
      }

      const [updated] = await tx
        .update(agentSettings)
        .set({ knowledge, updatedAt: new Date() })
        .where(
          and(
            eq(agentSettings.companyId, companyId),
            eq(agentSettings.storeId, storeId),
          ),
        )
        .returning({ updatedAt: agentSettings.updatedAt });

      const resolved = await this.resolveIn(
        tx,
        companyId,
        storeId,
        userId,
        input.logIds,
      );
      return { knowledge, updatedAt: updated.updatedAt, resolved };
    });
  }

  /** Takes questions off the list without an answer. */
  async skip(
    companyId: string,
    storeId: string,
    userId: string,
    logIds: string[],
  ) {
    const resolved = await this.resolveIn(
      this.db,
      companyId,
      storeId,
      userId,
      logIds,
    );
    return { resolved };
  }

  private async resolveIn(
    conn: Pick<db, 'update'>,
    companyId: string,
    storeId: string,
    userId: string,
    logIds: string[],
  ) {
    if (!logIds.length) return 0;
    const rows = await conn
      .update(agentLogs)
      .set({ resolvedAt: new Date(), resolvedBy: userId })
      .where(
        and(
          inArray(agentLogs.id, logIds),
          eq(agentLogs.companyId, companyId),
          eq(agentLogs.storeId, storeId),
          isNull(agentLogs.resolvedAt),
        ),
      )
      .returning({ id: agentLogs.id });
    return rows.length;
  }
}

/** The same question, however it was typed: case, spacing, end marks. */
export function questionKey(message: string): string {
  return message
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[\s?!.,]+$/g, '')
    .trim();
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Groups turns (newest first) by question, most asked first. A question
 * that got a reply rated bad shows that reply, so the merchant sees what
 * was wrong with it.
 */
export function groupQuestions(
  rows: Array<{
    id: string;
    customerMessage: string;
    agentReply: string;
    handoverKind: string | null;
    rating: string | null;
    createdAt: Date;
  }>,
): TeachQuestion[] {
  const groups = new Map<string, TeachQuestion>();
  for (const row of rows) {
    const key = questionKey(row.customerMessage);
    if (!key) continue;
    const bad = row.rating === 'bad' && row.handoverKind !== 'cant_answer';
    const group = groups.get(key);
    if (group) {
      group.asked += 1;
      group.logIds.push(row.id);
      // Passed on even once: it had no answer, whatever else was rated.
      if (!bad) group.why = 'cant_answer';
      if (bad && !group.reply) group.reply = row.agentReply;
      continue;
    }
    groups.set(key, {
      question: oneLine(row.customerMessage),
      asked: 1,
      why: bad ? 'bad_reply' : 'cant_answer',
      reply: bad ? row.agentReply : null,
      lastAskedAt: row.createdAt,
      logIds: [row.id],
    });
  }
  return [...groups.values()].sort(
    (a, b) =>
      b.asked - a.asked || b.lastAskedAt.getTime() - a.lastAskedAt.getTime(),
  );
}

/** The knowledge with the answer added under its question, a blank line
 *  from what was there. */
export function withAnswer(
  knowledge: string,
  question: string,
  answer: string,
): string {
  const entry = `${question}\n${answer}`;
  const current = knowledge.trim();
  return current ? `${current}\n\n${entry}` : entry;
}
