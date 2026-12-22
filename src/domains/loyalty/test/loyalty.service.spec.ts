/// <reference types="jest" />
import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import {
  LoyaltyService,
  calcPointsToEarn,
  calcRedemptionValueMinor,
  pointsUsedMessage,
} from '../loyalty.service';
import { CacheService } from 'src/infrastructure/cache/cache.service';

// ── Static mocks ──────────────────────────────────────────────────────────────

const mockTx = {
  select: jest.fn().mockReturnThis(),
  from: jest.fn().mockReturnThis(),
  where: jest.fn().mockReturnThis(),
  limit: jest.fn().mockResolvedValue([]),
  for: jest.fn().mockReturnThis(),
  insert: jest.fn().mockReturnThis(),
  values: jest.fn().mockReturnThis(),
  update: jest.fn().mockReturnThis(),
  set: jest.fn().mockReturnThis(),
  onConflictDoUpdate: jest.fn().mockResolvedValue([]),
  execute: jest.fn().mockResolvedValue([]),
};

const mockDb = {
  select: jest.fn().mockReturnThis(),
  from: jest.fn().mockReturnThis(),
  where: jest.fn().mockReturnThis(),
  limit: jest.fn().mockResolvedValue([]),
  for: jest.fn().mockReturnThis(),
  insert: jest.fn().mockReturnThis(),
  values: jest.fn().mockReturnThis(),
  returning: jest.fn().mockResolvedValue([]),
  update: jest.fn().mockReturnThis(),
  set: jest.fn().mockReturnThis(),
  onConflictDoUpdate: jest.fn().mockResolvedValue([]),
  execute: jest.fn().mockResolvedValue([]),
  transaction: jest.fn(),
};

const mockCacheService = {
  getOrSetVersioned: jest.fn(),
  bumpCompanyVersion: jest.fn().mockResolvedValue(undefined),
};

// ── Fixtures ──────────────────────────────────────────────────────────────────

const COMPANY = 'company-1';
const CUSTOMER = 'customer-1';
const ORDER = 'order-1';

const mockSettings = {
  id: 'settings-1',
  companyId: COMPANY,
  enabled: true,
  earnRate: 1,
  earnAmount: 100,
  pointValueMinor: 1000, // ₦10 per point
  minRedemptionPoints: 50,
};

const mockOrder = {
  id: ORDER,
  status: 'pending_payment',
  subtotal: '5000',
  discountTotal: '0',
  taxTotal: '0',
  shippingTotal: '500',
};

// ── Pure function tests ───────────────────────────────────────────────────────

describe('calcPointsToEarn', () => {
  it('returns 0 when earnAmount is zero', () => {
    expect(calcPointsToEarn(1, 0, 5000)).toBe(0);
  });

  it('floors fractional results', () => {
    // 150 / 100 * 1 = 1.5 → 1
    expect(calcPointsToEarn(1, 100, 150)).toBe(1);
  });

  it('scales by earnRate', () => {
    // 500 / 100 * 2 = 10
    expect(calcPointsToEarn(2, 100, 500)).toBe(10);
  });

  it('returns 0 when order amount is too small for even 1 point', () => {
    // 50 / 100 * 1 = 0.5 → 0
    expect(calcPointsToEarn(1, 100, 50)).toBe(0);
  });

  it('handles large order amounts correctly', () => {
    // 10000 / 100 * 1 = 100
    expect(calcPointsToEarn(1, 100, 10000)).toBe(100);
  });
});

describe('pointsUsedMessage', () => {
  it('says how many points and what they took off', () => {
    expect(pointsUsedMessage(1500, 1_500_000, 'NGN')).toBe(
      '1,500 points, ₦15,000 off',
    );
    expect(pointsUsedMessage(1, 1000, 'NGN')).toBe('1 point, ₦10 off');
  });
});

describe('calcRedemptionValueMinor', () => {
  it('returns points × pointValueMinor', () => {
    expect(calcRedemptionValueMinor(1000, 100)).toBe(100_000);
  });

  it('returns 0 for zero points', () => {
    expect(calcRedemptionValueMinor(1000, 0)).toBe(0);
  });

  it('scales with different point values', () => {
    expect(calcRedemptionValueMinor(500, 10)).toBe(5000);
  });
});

// ── LoyaltyService tests ──────────────────────────────────────────────────────

describe('LoyaltyService', () => {
  let service: LoyaltyService;

  beforeEach(async () => {
    jest.clearAllMocks();

    // Reset default return values after clearAllMocks
    mockTx.select.mockReturnThis();
    mockTx.from.mockReturnThis();
    mockTx.where.mockReturnThis();
    mockTx.limit.mockResolvedValue([]);
    mockTx.for.mockReturnThis();
    mockTx.insert.mockReturnThis();
    mockTx.values.mockReturnThis();
    mockTx.update.mockReturnThis();
    mockTx.set.mockReturnThis();
    mockTx.onConflictDoUpdate.mockResolvedValue([]);
    mockTx.execute.mockResolvedValue([]);

    mockDb.select.mockReturnThis();
    mockDb.from.mockReturnThis();
    mockDb.where.mockReturnThis();
    mockDb.limit.mockResolvedValue([]);
    mockDb.for.mockReturnThis();
    mockDb.insert.mockReturnThis();
    mockDb.values.mockReturnThis();
    mockDb.returning.mockResolvedValue([]);
    mockDb.update.mockReturnThis();
    mockDb.set.mockReturnThis();
    mockDb.onConflictDoUpdate.mockResolvedValue([]);
    mockDb.execute.mockResolvedValue([]);
    mockDb.transaction.mockImplementation(
      async (fn: (tx: typeof mockTx) => Promise<any>) => fn(mockTx),
    );

    mockCacheService.getOrSetVersioned.mockResolvedValue(mockSettings);
    mockCacheService.bumpCompanyVersion.mockResolvedValue(undefined);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LoyaltyService,
        { provide: DRIZZLE, useValue: mockDb },
        { provide: CacheService, useValue: mockCacheService },
      ],
    }).compile();

    service = module.get<LoyaltyService>(LoyaltyService);
  });

  // ── getSettings ─────────────────────────────────────────────────────────────

  describe('getSettings', () => {
    it('returns cached result without hitting DB', async () => {
      mockCacheService.getOrSetVersioned.mockResolvedValue(mockSettings);

      const result = await service.getSettings(COMPANY);

      expect(mockCacheService.getOrSetVersioned).toHaveBeenCalledWith(
        COMPANY,
        ['loyalty', 'settings'],
        expect.any(Function),
        expect.objectContaining({ ttlSeconds: 300 }),
      );
      expect(result).toEqual(mockSettings);
      expect(mockDb.select).not.toHaveBeenCalled();
    });

    it('queries DB inside the cache factory on cache miss', async () => {
      mockCacheService.getOrSetVersioned.mockImplementationOnce(
        (_c: any, _k: any, fn: () => any) => fn(),
      );
      mockDb.limit.mockResolvedValueOnce([mockSettings]);

      const result = await service.getSettings(COMPANY);

      expect(mockDb.select).toHaveBeenCalled();
      expect(result).toEqual(mockSettings);
    });

    it('returns null when no settings row exists', async () => {
      mockCacheService.getOrSetVersioned.mockImplementationOnce(
        (_c: any, _k: any, fn: () => any) => fn(),
      );
      // default mockDb.limit resolves to []

      const result = await service.getSettings(COMPANY);

      expect(result).toBeNull();
    });
  });

  // ── creditForOrder ───────────────────────────────────────────────────────────

  describe('creditForOrder', () => {
    it('returns early without touching DB when customerId is null', async () => {
      await service.creditForOrder(COMPANY, null, ORDER, 5000);

      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('returns early when loyalty programme is disabled', async () => {
      mockCacheService.getOrSetVersioned.mockResolvedValue({
        ...mockSettings,
        enabled: false,
      });

      await service.creditForOrder(COMPANY, CUSTOMER, ORDER, 5000);

      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('returns early when calculated points are zero', async () => {
      // earnAmount=100 but orderAmount=50 → floor(0.5 * 1) = 0
      await service.creditForOrder(COMPANY, CUSTOMER, ORDER, 50);

      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('locks the order before checking whether it was already credited', async () => {
      await service.creditForOrder(COMPANY, CUSTOMER, ORDER, 5000);

      // Two payments at once must not both see "not credited yet".
      const lockCall = mockTx.execute.mock.invocationCallOrder[0];
      const checkCall = mockTx.select.mock.invocationCallOrder[0];
      expect(lockCall).toBeLessThan(checkCall);
      const lockSql = JSON.stringify(mockTx.execute.mock.calls[0][0]);
      expect(lockSql).toContain('pg_advisory_xact_lock');
      expect(lockSql).toContain(`loyalty-earn:${ORDER}`);
    });

    it('skips insert when earn ledger entry already exists (idempotency)', async () => {
      mockTx.limit.mockResolvedValueOnce([{ id: 'existing-ledger' }]);

      await service.creditForOrder(COMPANY, CUSTOMER, ORDER, 5000);

      expect(mockTx.insert).not.toHaveBeenCalled();
    });

    it('inserts ledger and upserts balance on first credit', async () => {
      // default mockTx.limit → [] (no existing entry)

      await service.creditForOrder(COMPANY, CUSTOMER, ORDER, 5000);

      expect(mockDb.transaction).toHaveBeenCalled();
      expect(mockTx.insert).toHaveBeenCalledTimes(2); // ledger + balance upsert
      expect(mockCacheService.bumpCompanyVersion).toHaveBeenCalledWith(COMPANY);
    });

    it('credits the correct number of points based on earnRate/earnAmount', async () => {
      // default mockTx.limit → [] (no existing entry)

      // 5000 / 100 * 1 = 50 points
      await service.creditForOrder(COMPANY, CUSTOMER, ORDER, 5000);

      expect(mockTx.values).toHaveBeenCalledWith(
        expect.objectContaining({
          points: 50,
          type: 'earn',
          referenceId: ORDER,
        }),
      );
    });

    it('does not throw when the transaction fails (fire-and-forget)', async () => {
      mockDb.transaction.mockRejectedValueOnce(new Error('DB error'));

      await expect(
        service.creditForOrder(COMPANY, CUSTOMER, ORDER, 5000),
      ).resolves.toBeUndefined();
    });
  });

  // ── redeemPoints ─────────────────────────────────────────────────────────────

  describe('redeemPoints', () => {
    beforeEach(() => {
      // Default: customer and order exist
      mockDb.limit
        .mockResolvedValueOnce([{ id: CUSTOMER }])
        .mockResolvedValueOnce([mockOrder]);
    });

    it('throws BadRequestException when programme is disabled', async () => {
      mockCacheService.getOrSetVersioned.mockResolvedValue({
        ...mockSettings,
        enabled: false,
      });

      await expect(
        service.redeemPoints(COMPANY, CUSTOMER, ORDER, 50),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws BadRequestException when points below minimum', async () => {
      // minRedemptionPoints = 50, trying to redeem 10
      await expect(
        service.redeemPoints(COMPANY, CUSTOMER, ORDER, 10),
      ).rejects.toThrow('Minimum redemption is 50 points');
    });

    it('throws NotFoundException when customer does not exist', async () => {
      // Override default: customer not found
      mockDb.limit.mockReset();
      mockDb.limit
        .mockResolvedValueOnce([]) // customer missing
        .mockResolvedValueOnce([mockOrder]);

      await expect(
        service.redeemPoints(COMPANY, CUSTOMER, ORDER, 50),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws NotFoundException when order does not exist', async () => {
      mockDb.limit.mockReset();
      mockDb.limit
        .mockResolvedValueOnce([{ id: CUSTOMER }])
        .mockResolvedValueOnce([]); // order missing

      await expect(
        service.redeemPoints(COMPANY, CUSTOMER, ORDER, 50),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws BadRequestException when customer has insufficient points', async () => {
      // default tx.limit → [] so currentPoints = 0 < 50 → insufficient

      await expect(
        service.redeemPoints(COMPANY, CUSTOMER, ORDER, 50),
      ).rejects.toThrow('Insufficient points');
    });

    it('deducts points and updates order discount on success', async () => {
      mockTx.limit.mockResolvedValueOnce([{ points: 200 }]);

      const result = await service.redeemPoints(COMPANY, CUSTOMER, ORDER, 50);

      expect(mockTx.insert).toHaveBeenCalledTimes(2); // ledger + history
      expect(mockTx.update).toHaveBeenCalledTimes(2); // balance + order
      expect(result).toEqual({
        pointsRedeemed: 50,
        discountMinor: 50_000, // 50 pts × 1000 minor/pt
      });
    });

    it.each(['paid', 'awaiting_dispatch', 'fulfilled', 'cancelled'])(
      'leaves the points alone on a %s order',
      async (status) => {
        mockDb.limit.mockReset();
        mockDb.limit
          .mockResolvedValueOnce([{ id: CUSTOMER }])
          .mockResolvedValueOnce([{ ...mockOrder, status }]);

        await expect(
          service.redeemPoints(COMPANY, CUSTOMER, ORDER, 50),
        ).rejects.toThrow(
          'Loyalty points can only be used before an order is paid.',
        );
        expect(mockTx.insert).not.toHaveBeenCalled();
        expect(mockTx.update).not.toHaveBeenCalled();
      },
    );

    it("works inside the caller's transaction, so the invoice moves with it", async () => {
      mockDb.limit.mockReset();
      mockTx.limit
        .mockResolvedValueOnce([{ id: CUSTOMER }])
        .mockResolvedValueOnce([mockOrder])
        .mockResolvedValueOnce([{ points: 200 }]);

      await service.redeemPoints(
        COMPANY,
        CUSTOMER,
        ORDER,
        50,
        {},
        { tx: mockTx as never },
      );

      expect(mockDb.transaction).not.toHaveBeenCalled();
      expect(mockTx.set).toHaveBeenCalledWith(
        expect.objectContaining({ total: '5000', totalMinor: 500_000 }),
      );
    });

    it("writes the points used to the order's history", async () => {
      mockTx.limit.mockResolvedValueOnce([{ points: 200 }]);

      await service.redeemPoints(COMPANY, CUSTOMER, ORDER, 50, {
        userId: 'user-1',
        ip: '10.0.0.1',
      });

      expect(mockTx.values).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: ORDER,
          type: 'loyalty_points_used',
          actorUserId: 'user-1',
          ipAddress: '10.0.0.1',
          message: '50 points, ₦500 off',
        }),
      );
    });

    it('computes order total correctly from major unit string fields', async () => {
      // order: subtotal=5000, tax=0, shipping=500, discount=0 → gross=5500
      // redeem 50 pts at ₦10/pt → discount=₦500 → newTotal=₦5000
      mockTx.limit.mockResolvedValueOnce([{ points: 200 }]);

      await service.redeemPoints(COMPANY, CUSTOMER, ORDER, 50);

      expect(mockTx.set).toHaveBeenCalledWith(
        expect.objectContaining({
          discountTotal: '500',
          discountTotalMinor: 50_000,
          total: '5000',
          totalMinor: 500_000,
        }),
      );
    });

    it('clamps order total to zero when discount exceeds subtotal', async () => {
      // order subtotal=₦100, redeem 200 pts → discount=₦2000 → clamped to 0
      mockDb.limit.mockReset();
      mockDb.limit
        .mockResolvedValueOnce([{ id: CUSTOMER }])
        .mockResolvedValueOnce([
          {
            id: ORDER,
            status: 'pending_payment',
            subtotal: '100',
            discountTotal: '0',
            taxTotal: '0',
            shippingTotal: '0',
          },
        ]);
      mockTx.limit.mockResolvedValueOnce([{ points: 500 }]);

      await service.redeemPoints(COMPANY, CUSTOMER, ORDER, 200);

      expect(mockTx.set).toHaveBeenCalledWith(
        expect.objectContaining({ total: '0', totalMinor: 0 }),
      );
    });

    it('accumulates discount when order already has a discount', async () => {
      // existing discount=₦200, add ₦500 → new discount=₦700, total=5000-700=4300
      mockDb.limit.mockReset();
      mockDb.limit
        .mockResolvedValueOnce([{ id: CUSTOMER }])
        .mockResolvedValueOnce([
          {
            id: ORDER,
            status: 'pending_payment',
            subtotal: '5000',
            discountTotal: '200',
            taxTotal: '0',
            shippingTotal: '0',
          },
        ]);
      mockTx.limit.mockResolvedValueOnce([{ points: 200 }]);

      await service.redeemPoints(COMPANY, CUSTOMER, ORDER, 50);

      expect(mockTx.set).toHaveBeenCalledWith(
        expect.objectContaining({ discountTotal: '700', total: '4300' }),
      );
    });

    it('bumps company cache version after successful redemption', async () => {
      mockTx.limit.mockResolvedValueOnce([{ points: 200 }]);

      await service.redeemPoints(COMPANY, CUSTOMER, ORDER, 50);

      expect(mockCacheService.bumpCompanyVersion).toHaveBeenCalledWith(COMPANY);
    });
  });

  // ── burnPointsForOrder ───────────────────────────────────────────────────────

  describe('burnPointsForOrder', () => {
    it("writes the points used at the till to the order's history", async () => {
      mockTx.limit.mockResolvedValueOnce([{ points: 200 }]);

      await service.burnPointsForOrder(COMPANY, CUSTOMER, ORDER, 50, {
        discountMinor: 50_050,
        currency: 'NGN',
        by: { userId: 'user-1' },
      });

      expect(mockTx.values).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: ORDER,
          type: 'loyalty_points_used',
          actorUserId: 'user-1',
          message: '50 points, ₦500.50 off',
        }),
      );
    });
  });

  // ── adjustPoints ─────────────────────────────────────────────────────────────

  describe('adjustPoints', () => {
    beforeEach(() => {
      // Default: customer exists
      mockDb.limit.mockResolvedValueOnce([{ id: CUSTOMER }]);
    });

    it('throws BadRequestException when delta is zero', async () => {
      await expect(
        service.adjustPoints(COMPANY, CUSTOMER, 0, 'note'),
      ).rejects.toThrow('Delta cannot be zero');
    });

    it('throws NotFoundException when customer does not exist', async () => {
      mockDb.limit.mockReset();
      mockDb.limit.mockResolvedValueOnce([]); // customer missing

      await expect(
        service.adjustPoints(COMPANY, CUSTOMER, 10, 'note'),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws BadRequestException when negative delta would go below zero', async () => {
      // tx.limit default → [] → current = 0; 0 + (-10) < 0 → throws
      await expect(
        service.adjustPoints(COMPANY, CUSTOMER, -10, 'note'),
      ).rejects.toThrow('Cannot reduce below zero');
    });

    it('inserts ledger entry and upserts balance for positive adjustment', async () => {
      await service.adjustPoints(COMPANY, CUSTOMER, 100, 'bonus');

      expect(mockTx.insert).toHaveBeenCalledTimes(2); // ledger + balance upsert
      expect(mockTx.values).toHaveBeenCalledWith(
        expect.objectContaining({ points: 100, type: 'adjust', note: 'bonus' }),
      );
    });

    it('inserts ledger entry and upserts balance for negative adjustment when balance is sufficient', async () => {
      mockTx.limit.mockResolvedValueOnce([{ points: 200 }]);

      await service.adjustPoints(COMPANY, CUSTOMER, -50, 'correction');

      expect(mockTx.insert).toHaveBeenCalledTimes(2);
      expect(mockTx.values).toHaveBeenCalledWith(
        expect.objectContaining({
          points: -50,
          type: 'adjust',
          note: 'correction',
        }),
      );
    });

    it('bumps company cache version after adjustment', async () => {
      await service.adjustPoints(COMPANY, CUSTOMER, 50, 'bonus');

      expect(mockCacheService.bumpCompanyVersion).toHaveBeenCalledWith(COMPANY);
    });
  });
});
