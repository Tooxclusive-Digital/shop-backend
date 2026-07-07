import { Injectable } from '@nestjs/common';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import type { ChatTurn } from './assistant-chat.service';

const HISTORY_TTL_SECONDS = 24 * 60 * 60;
const MAX_STORED_TURNS = 40;

@Injectable()
export class AssistantHistoryService {
  constructor(private readonly cache: CacheService) {}

  private key(companyId: string, storeId: string, userId: string) {
    return `assistant:history:${companyId}:${storeId}:${userId}`;
  }

  async get(
    companyId: string,
    storeId: string,
    userId: string,
  ): Promise<ChatTurn[]> {
    const history = await this.cache.get<ChatTurn[]>(
      this.key(companyId, storeId, userId),
    );
    return history ?? [];
  }

  async updateFeedback(
    companyId: string,
    storeId: string,
    userId: string,
    logId: string,
    rating: 'good' | 'bad' | null,
  ): Promise<void> {
    const existing = await this.get(companyId, storeId, userId);
    const next = existing.map((turn) =>
      turn.logId === logId ? { ...turn, feedback: rating } : turn,
    );

    await this.cache.set(this.key(companyId, storeId, userId), next, {
      ttlSeconds: HISTORY_TTL_SECONDS,
    });
  }

  async append(
    companyId: string,
    storeId: string,
    userId: string,
    turns: ChatTurn[],
  ): Promise<ChatTurn[]> {
    const existing = await this.get(companyId, storeId, userId);
    // Cap stored history so a very long-running conversation doesn't grow
    // the Redis value or the prompt sent to OpenAI without bound.
    const next = [...existing, ...turns].slice(-MAX_STORED_TURNS);

    await this.cache.set(this.key(companyId, storeId, userId), next, {
      ttlSeconds: HISTORY_TTL_SECONDS,
    });

    return next;
  }
}
