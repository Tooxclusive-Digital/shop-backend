/// <reference types="jest" />
import { Test, TestingModule } from '@nestjs/testing';
import { AssistantHistoryService } from 'src/domains/assistant/services/assistant-history.service';
import { CacheService } from 'src/infrastructure/cache/cache.service';

const COMPANY_ID = 'a1b2c3d4-0000-4000-8000-000000000001';
const STORE_ID = 'b2c3d4e5-0000-4000-8000-000000000002';
const USER_ID = 'c3d4e5f6-0000-4000-8000-000000000003';

const mockCache = {
  get: jest.fn(),
  set: jest.fn(),
};

describe('AssistantHistoryService', () => {
  let service: AssistantHistoryService;

  beforeEach(async () => {
    jest.resetAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AssistantHistoryService,
        { provide: CacheService, useValue: mockCache },
      ],
    }).compile();

    service = module.get<AssistantHistoryService>(AssistantHistoryService);
  });

  describe('get', () => {
    it('returns an empty array when nothing is cached', async () => {
      mockCache.get.mockResolvedValue(undefined);

      const result = await service.get(COMPANY_ID, STORE_ID, USER_ID);

      expect(result).toEqual([]);
    });

    it('returns the cached turns scoped by company/store/user', async () => {
      mockCache.get.mockResolvedValue([
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: 'hello' },
      ]);

      const result = await service.get(COMPANY_ID, STORE_ID, USER_ID);

      expect(result).toEqual([
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: 'hello' },
      ]);
      expect(mockCache.get).toHaveBeenCalledWith(
        `assistant:history:${COMPANY_ID}:${STORE_ID}:${USER_ID}`,
      );
    });
  });

  describe('append', () => {
    it('appends new turns to existing history and persists with a 24h TTL', async () => {
      mockCache.get.mockResolvedValue([
        { role: 'user', content: 'first' },
        { role: 'assistant', content: 'reply' },
      ]);
      mockCache.set.mockResolvedValue(undefined);

      const result = await service.append(COMPANY_ID, STORE_ID, USER_ID, [
        { role: 'user', content: 'second' },
        { role: 'assistant', content: 'reply2' },
      ]);

      expect(result).toEqual([
        { role: 'user', content: 'first' },
        { role: 'assistant', content: 'reply' },
        { role: 'user', content: 'second' },
        { role: 'assistant', content: 'reply2' },
      ]);
      expect(mockCache.set).toHaveBeenCalledWith(
        `assistant:history:${COMPANY_ID}:${STORE_ID}:${USER_ID}`,
        result,
        { ttlSeconds: 24 * 60 * 60 },
      );
    });

    it('caps stored history at 40 turns', async () => {
      const existing = Array.from({ length: 40 }, (_, i) => ({
        role: i % 2 === 0 ? ('user' as const) : ('assistant' as const),
        content: `turn ${i}`,
      }));
      mockCache.get.mockResolvedValue(existing);
      mockCache.set.mockResolvedValue(undefined);

      const result = await service.append(COMPANY_ID, STORE_ID, USER_ID, [
        { role: 'user', content: 'newest question' },
        { role: 'assistant', content: 'newest answer' },
      ]);

      expect(result).toHaveLength(40);
      expect(result[result.length - 1]).toEqual({
        role: 'assistant',
        content: 'newest answer',
      });
      expect(result[0]).not.toEqual({ role: 'user', content: 'turn 0' });
    });

    it('scopes different users at the same company/store to separate keys', async () => {
      mockCache.get.mockResolvedValue([]);
      mockCache.set.mockResolvedValue(undefined);

      await service.append(COMPANY_ID, STORE_ID, 'user-a', [
        { role: 'user', content: 'from user a' },
      ]);
      await service.append(COMPANY_ID, STORE_ID, 'user-b', [
        { role: 'user', content: 'from user b' },
      ]);

      const keysUsed = mockCache.set.mock.calls.map((call) => call[0]);
      expect(new Set(keysUsed).size).toBe(2);
    });
  });
});
