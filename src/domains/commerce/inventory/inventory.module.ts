// src/modules/inventory/inventory.module.ts
import { Module } from '@nestjs/common';
import { DrizzleModule } from 'src/infrastructure/drizzle/drizzle.module';
import { CacheModule } from 'src/infrastructure/cache/cache.module';
import { AuditModule } from 'src/domains/audit/audit.module';
import { NotificationModule } from 'src/domains/notification/notification.module';
import { InventoryLocationsService } from './services/inventory-locations.service';
import { InventoryStockService } from './services/inventory-stock.service';
import { TransferStoreMatchingService } from './services/transfer-store-matching.service';
import { InventoryTransfersService } from './services/inventory-transfers.service';
import { InventoryLedgerService } from './services/inventory-ledger.service';
import { StockCountsService } from './services/stock-counts.service';
import { StockPlanningService } from './services/stock-planning.service';
import { InventoryAvailabilityService } from './services/inventory-availability.service';
import { InventoryReportService } from 'src/domains/reports/services/inventory-report.service';
import { InventoryReservationExpiryCronService } from './services/inventory-reservation-expiry.cron.service';

@Module({
  imports: [DrizzleModule, CacheModule, AuditModule, NotificationModule],
  providers: [
    InventoryLocationsService,
    InventoryStockService,
    InventoryTransfersService,
    TransferStoreMatchingService,
    InventoryLedgerService,
    InventoryAvailabilityService,
    InventoryReportService,
    InventoryReservationExpiryCronService,
    StockCountsService,
    StockPlanningService,
  ],
  exports: [
    InventoryStockService,
    InventoryLocationsService,
    InventoryTransfersService,
    InventoryLedgerService,
    InventoryAvailabilityService,
    InventoryReportService,
    StockCountsService,
    StockPlanningService,
  ], // for checkout / orders later
})
export class InventoryModule {}
