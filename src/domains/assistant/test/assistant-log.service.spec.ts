/// <reference types="jest" />
import { Test, TestingModule } from '@nestjs/testing';
import { AssistantLogService } from 'src/domains/assistant/services/assistant-log.service';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { CacheService } from 'src/infrastructure/cache/cache.service';

const COMPANY_ID = 'a1b2c3d4-0000-4000-8000-000000000001';
const STORE_ID = 'b2c3d4e5-0000-4000-8000-000000000002';
const USER_ID = 'c3d4e5f6-0000-4000-8000-000000000003';

const mockDb = {
  insert: jest.fn().mockReturnThis(),
  values: jest.fn().mockReturnThis(),
  returning: jest.fn().mockResolvedValue([{ id: 'log-id-123' }]),
  update: jest.fn().mockReturnThis(),
  set: jest.fn().mockReturnThis(),
  select: jest.fn().mockReturnThis(),
  from: jest.fn().mockReturnThis(),
  where: jest.fn().mockReturnThis(),
  orderBy: jest.fn().mockReturnThis(),
  limit: jest.fn().mockReturnThis(),
  execute: jest.fn().mockResolvedValue([]),
};

const mockCache = {
  get: jest.fn(),
  set: jest.fn(),
};

describe('AssistantLogService', () => {
  let service: AssistantLogService;

  beforeEach(async () => {
    jest.resetAllMocks();
    mockDb.insert.mockReturnThis();
    mockDb.values.mockReturnThis();
    mockDb.returning.mockResolvedValue([{ id: 'log-id-123' }]);
    mockDb.update.mockReturnThis();
    mockDb.set.mockReturnThis();
    mockDb.select.mockReturnThis();
    mockDb.from.mockReturnThis();
    mockDb.where.mockReturnThis();
    mockDb.orderBy.mockReturnThis();
    mockDb.limit.mockReturnThis();
    mockDb.execute.mockResolvedValue([]);
    mockCache.get.mockResolvedValue(undefined);
    mockCache.set.mockResolvedValue(undefined);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AssistantLogService,
        { provide: DRIZZLE, useValue: mockDb },
        { provide: CacheService, useValue: mockCache },
      ],
    }).compile();

    service = module.get<AssistantLogService>(AssistantLogService);
  });

  it('inserts a log row with the given fields', async () => {
    await service.log({
      companyId: COMPANY_ID,
      storeId: STORE_ID,
      userId: USER_ID,
      userMessage: 'how many orders this week',
      assistantReply: 'You had 12 orders this week.',
      toolCalls: [
        {
          name: 'get_sales_summary',
          args: { range: '7d' },
          result: { totalOrders: 12 },
        },
      ],
      model: 'gpt-4o-mini',
      latencyMs: 1234,
    });

    expect(mockDb.insert).toHaveBeenCalled();
    expect(mockDb.values).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: COMPANY_ID,
        storeId: STORE_ID,
        userId: USER_ID,
        userMessage: 'how many orders this week',
        assistantReply: 'You had 12 orders this week.',
        toolCalls: [
          {
            name: 'get_sales_summary',
            args: { range: '7d' },
            result: { totalOrders: 12 },
          },
        ],
        model: 'gpt-4o-mini',
        latencyMs: 1234,
      }),
    );
  });

  it('inserts toolCalls as null when no tool was called', async () => {
    await service.log({
      companyId: COMPANY_ID,
      storeId: STORE_ID,
      userId: USER_ID,
      userMessage: 'hello',
      assistantReply: 'Hi there!',
      toolCalls: null,
      model: 'gpt-4o-mini',
      latencyMs: 500,
    });

    expect(mockDb.values).toHaveBeenCalledWith(
      expect.objectContaining({ toolCalls: null }),
    );
  });

  it('returns the inserted row id on success', async () => {
    mockDb.returning.mockResolvedValue([{ id: 'log-id-456' }]);

    const result = await service.log({
      companyId: COMPANY_ID,
      storeId: STORE_ID,
      userId: USER_ID,
      userMessage: 'hello',
      assistantReply: 'hi',
      toolCalls: null,
      model: 'gpt-4o-mini',
      latencyMs: 10,
    });

    expect(result).toBe('log-id-456');
  });

  it('returns null if the insert succeeds but no row/id comes back', async () => {
    mockDb.returning.mockResolvedValue([]);

    const result = await service.log({
      companyId: COMPANY_ID,
      storeId: STORE_ID,
      userId: USER_ID,
      userMessage: 'hello',
      assistantReply: 'hi',
      toolCalls: null,
      model: 'gpt-4o-mini',
      latencyMs: 10,
    });

    expect(result).toBeNull();
  });

  it('swallows insert failures instead of throwing (must never break the chat response)', async () => {
    mockDb.returning.mockRejectedValue(new Error('DB unavailable'));

    await expect(
      service.log({
        companyId: COMPANY_ID,
        storeId: STORE_ID,
        userId: USER_ID,
        userMessage: 'hello',
        assistantReply: 'hi',
        toolCalls: null,
        model: 'gpt-4o-mini',
        latencyMs: 10,
      }),
    ).resolves.toBeNull();
  });

  describe('rate', () => {
    it('updates rating and reviewedAt, scoped by id AND companyId, and returns true on success', async () => {
      mockDb.returning.mockResolvedValue([{ id: 'log-id-123' }]);

      const result = await service.rate(COMPANY_ID, 'log-id-123', 'good');

      expect(result).toBe(true);
      expect(mockDb.update).toHaveBeenCalled();
      expect(mockDb.set).toHaveBeenCalledWith(
        expect.objectContaining({
          rating: 'good',
          reviewedAt: expect.any(Date),
        }),
      );
      expect(mockDb.where).toHaveBeenCalled();
    });

    it('returns false when no row matches (wrong id or wrong company)', async () => {
      mockDb.returning.mockResolvedValue([]);

      const result = await service.rate(COMPANY_ID, 'nonexistent-id', 'bad');

      expect(result).toBe(false);
    });
  });

  describe('getGoodExamples', () => {
    it('returns the cached value without querying the DB on a cache hit', async () => {
      const cached = [{ userMessage: 'hi', assistantReply: 'hello' }];
      mockCache.get.mockResolvedValue(cached);

      const result = await service.getGoodExamples(COMPANY_ID);

      expect(result).toEqual(cached);
      expect(mockDb.select).not.toHaveBeenCalled();
    });

    it('queries good-rated rows for this company and caches the result for 12h on a cache miss', async () => {
      mockCache.get.mockResolvedValue(undefined);
      const rows = [
        {
          userMessage: 'how many orders this week',
          assistantReply: 'You had 12 orders.',
        },
      ];
      mockDb.execute.mockResolvedValue(rows);

      const result = await service.getGoodExamples(COMPANY_ID);

      expect(result).toEqual(rows);
      expect(mockDb.where).toHaveBeenCalled();
      expect(mockCache.set).toHaveBeenCalledWith(
        `assistant:good-examples:${COMPANY_ID}`,
        rows,
        { ttlSeconds: 12 * 60 * 60 },
      );
    });
  });
});
