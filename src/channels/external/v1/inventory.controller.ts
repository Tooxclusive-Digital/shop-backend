import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Throttle, seconds } from '@nestjs/throttler';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { InventoryStockService } from 'src/domains/commerce/inventory/services/inventory-stock.service';
import { ApiKeyGuard } from 'src/domains/iam/api-keys/guard/api-key.guard';
import { ApiScopes } from 'src/domains/iam/api-keys/decorators/api-scopes.decorator';
import { ApiKeyThrottlerGuard } from '../common/guards/api-key-throttler.guard';
import { ApiConsumptionGuard } from '../common/guards/api-consumption.guard';
import {
  KeyCompanyId,
  KeyStoreId,
} from '../common/decorators/api-key-context.decorator';
import { InventoryQueryDto } from './dto/inventory-query.dto';

@ApiTags('Inventory')
@ApiSecurity('api-key')
@Controller('v1/inventory')
@UseGuards(ApiKeyGuard, ApiKeyThrottlerGuard, ApiConsumptionGuard)
@Throttle({ default: { ttl: seconds(60), limit: 60 } })
@ApiScopes('inventory:read')
export class ExternalInventoryController extends BaseController {
  constructor(private readonly inventoryStock: InventoryStockService) {
    super();
  }

  @Get()
  @ApiOperation({
    summary: 'Stock overview',
    description:
      'Requires scope inventory:read. Search by product name, variant ' +
      'title, or SKU; filter by locationId for branch availability.',
  })
  async overview(
    @KeyCompanyId() companyId: string,
    @KeyStoreId() storeId: string,
    @Query() query: InventoryQueryDto,
  ) {
    return this.inventoryStock.getInventoryOverview(companyId, {
      storeId,
      search: query.search,
      locationId: query.locationId,
      limit: query.limit,
      offset: query.offset,
    });
  }
}
