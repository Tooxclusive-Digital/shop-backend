import { Module } from '@nestjs/common';
import { InventoryController } from './inventory.controller';
import { StockCountsController } from './stock-counts.controller';
import { StockPlanningController } from './stock-planning.controller';

@Module({
  controllers: [
    InventoryController,
    StockCountsController,
    StockPlanningController,
  ],
})
export class AdminInventoryModule {}
