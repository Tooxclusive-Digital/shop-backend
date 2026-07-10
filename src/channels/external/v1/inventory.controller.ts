import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Throttle, seconds } from '@nestjs/throttler';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { InventoryStockService } from 'src/domains/commerce/inventory/services/inventory-stock.service';
import { ApiKeyGuard } from 'src/domains/iam/api-keys/guard/api-key.guard';
import { ApiScopes } from 'src/domains/iam/api-keys/decorators/api-scopes.decorator';
import { ApiKeyThrottlerGuard } from '../common/guards/api-key-throttler.guard';
import { KeyCompanyId } from '../common/decorators/api-key-context.decorator';
import { InventoryQueryDto } from './dto/inventory-query.dto';

@Controller('v1/inventory')
@UseGuards(ApiKeyGuard, ApiKeyThrottlerGuard)
@Throttle({ default: { ttl: seconds(60), limit: 60 } })
@ApiScopes('inventory:read')
export class ExternalInventoryController extends BaseController {
  constructor(private readonly inventoryStock: InventoryStockService) {
    super();
  }

  @Get()
  async overview(
    @KeyCompanyId() companyId: string,
    @Query() query: InventoryQueryDto,
  ) {
    return this.inventoryStock.getInventoryOverview(companyId, {
      search: query.search,
      locationId: query.locationId,
      limit: query.limit,
      offset: query.offset,
    });
  }
}
