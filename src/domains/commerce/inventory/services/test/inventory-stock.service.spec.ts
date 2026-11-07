/// <reference types="jest" />
import { Test, TestingModule } from '@nestjs/testing';
import { InventoryStockService } from 'src/domains/commerce/inventory/services/inventory-stock.service';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { InventoryLocationsService } from 'src/domains/commerce/inventory/services/inventory-locations.service';
import { InventoryLedgerService } from 'src/domains/commerce/inventory/services/inventory-ledger.service';

const COMPANY_ID = 'a1b2c3d4-0000-4000-8000-000000000001';
const STORE_ID = 'b2c3d4e5-0000-4000-8000-000000000002';

const mockDb = {};
const mockCache = {
  getOrSetVersioned: jest.fn(),
  bumpCompanyVersion: jest.fn(),
};
const mockAudit = { log: jest.fn() };
const mockLocations = {};
const mockLedger = {};

describe('InventoryStockService.getLowStockItems', () => {
  let service: InventoryStockService;

  beforeEach(async () => {
    jest.resetAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        InventoryStockService,
        { provide: DRIZZLE, useValue: mockDb },
        { provide: CacheService, useValue: mockCache },
        { provide: AuditLogService, useValue: mockAudit },
        { provide: InventoryLocationsService, useValue: mockLocations },
        { provide: InventoryLedgerService, useValue: mockLedger },
      ],
    }).compile();

    service = module.get<InventoryStockService>(InventoryStockService);
  });

  it('asks getInventoryOverview for low rows only, for this store and location', async () => {
    const spy = jest
      .spyOn(service, 'getInventoryOverview')
      .mockResolvedValue([]);

    await service.getLowStockItems(COMPANY_ID, STORE_ID, 'loc-1');

    expect(spy).toHaveBeenCalledWith(COMPANY_ID, {
      storeId: STORE_ID,
      locationId: 'loc-1',
      lowStockOnly: true,
      limit: 200,
    });
  });
});
