import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { assistantLogs } from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';

export type LoggedToolCall = {
  name: string;
  args: Record<string, unknown>;
  result: unknown;
};

export type AssistantLogEntry = {
  companyId: string;
  storeId: string;
  userId: string;
  userMessage: string;
  assistantReply: string;
  toolCalls: LoggedToolCall[] | null;
  model: string;
  latencyMs: number;
};

export type GoodExample = { userMessage: string; assistantReply: string };

const GOOD_EXAMPLES_LIMIT = 20;
const GOOD_EXAMPLES_TTL_SECONDS = 12 * 60 * 60;

@Injectable()
export class AssistantLogService {
  private readonly logger = new Logger(AssistantLogService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
  ) {}

  // Durable log for future fine-tuning/review — deliberately never allowed
  // to break the chat response itself, so a logging failure (e.g. a
  // transient DB blip) can't take down Andrea's actual reply to the user.
  async log(entry: AssistantLogEntry): Promise<void> {
    try {
      await this.db.insert(assistantLogs).values({
        companyId: entry.companyId,
        storeId: entry.storeId,
        userId: entry.userId,
        userMessage: entry.userMessage,
        assistantReply: entry.assistantReply,
        toolCalls: entry.toolCalls,
        model: entry.model,
        latencyMs: entry.latencyMs,
      });
    } catch (err) {
      this.logger.warn(
        `Failed to write assistant log: ${err instanceof Error ? err.message : err}`,
      );
    }
  }

  // Manually-rated "good" replies, used as few-shot style examples in the
  // system prompt (see AssistantChatService) — reinforces tone/format the
  // merchant has already approved, not facts (their numbers are stale by
  // the next request, so they're never presented as current data). Read on
  // every single chat turn, so it's cached plainly (not versioned — rating
  // changes are rare and don't need to bump a shared company cache
  // version) for 12h; a freshly-rated row picks up within that window.
  async getGoodExamples(companyId: string): Promise<GoodExample[]> {
    const cacheKey = `assistant:good-examples:${companyId}`;
    const cached = await this.cache.get<GoodExample[]>(cacheKey);
    if (cached) return cached;

    const rows = await this.db
      .select({
        userMessage: assistantLogs.userMessage,
        assistantReply: assistantLogs.assistantReply,
      })
      .from(assistantLogs)
      .where(
        and(
          eq(assistantLogs.companyId, companyId),
          eq(assistantLogs.rating, 'good'),
        ),
      )
      .orderBy(desc(assistantLogs.reviewedAt))
      .limit(GOOD_EXAMPLES_LIMIT)
      .execute();

    await this.cache.set(cacheKey, rows, {
      ttlSeconds: GOOD_EXAMPLES_TTL_SECONDS,
    });

    return rows;
  }
}
