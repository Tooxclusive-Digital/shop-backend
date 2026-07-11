import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Throttle, seconds } from '@nestjs/throttler';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { OrdersService } from 'src/domains/commerce/orders/orders.service';
import { ExternalListOrdersDto } from './dto/external-list-orders.dto';
import { ApiKeyGuard } from 'src/domains/iam/api-keys/guard/api-key.guard';
import { ApiScopes } from 'src/domains/iam/api-keys/decorators/api-scopes.decorator';
import { ApiKeyThrottlerGuard } from '../common/guards/api-key-throttler.guard';
import { ApiConsumptionGuard } from '../common/guards/api-consumption.guard';
import {
  KeyCompanyId,
  KeyStoreId,
} from '../common/decorators/api-key-context.decorator';

@ApiTags('Orders')
@ApiSecurity('api-key')
@Controller('v1/orders')
@UseGuards(ApiKeyGuard, ApiKeyThrottlerGuard, ApiConsumptionGuard)
@Throttle({ default: { ttl: seconds(60), limit: 60 } })
@ApiScopes('orders:read')
export class ExternalOrdersController extends BaseController {
  constructor(private readonly orders: OrdersService) {
    super();
  }

  @Get()
  @ApiOperation({
    summary: 'List/search orders',
    description:
      'Requires scope orders:read. Search matches order number or order ' +
      'id. Cursor-paginated: pass nextCursor from the previous response.',
  })
  async list(
    @KeyCompanyId() companyId: string,
    @KeyStoreId() storeId: string,
    @Query() query: ExternalListOrdersDto,
  ) {
    return this.orders.listOrdersKeyset(companyId, { ...query, storeId });
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Order detail',
    description:
      'Includes items plus payment and fulfillment status — use this ' +
      'instead of separate payment-verification or delivery endpoints.',
  })
  async detail(@KeyCompanyId() companyId: string, @Param('id') id: string) {
    return this.orders.getOrder(companyId, id);
  }
}
