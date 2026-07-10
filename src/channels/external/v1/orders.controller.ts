import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { Throttle, seconds } from '@nestjs/throttler';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { OrdersService } from 'src/domains/commerce/orders/orders.service';
import { ListOrdersDto } from 'src/domains/commerce/orders/dto/list-orders.dto';
import { ApiKeyGuard } from 'src/domains/iam/api-keys/guard/api-key.guard';
import { ApiScopes } from 'src/domains/iam/api-keys/decorators/api-scopes.decorator';
import { ApiKeyThrottlerGuard } from '../common/guards/api-key-throttler.guard';
import {
  KeyCompanyId,
  KeyStoreId,
} from '../common/decorators/api-key-context.decorator';

@Controller('v1/orders')
@UseGuards(ApiKeyGuard, ApiKeyThrottlerGuard)
@Throttle({ default: { ttl: seconds(60), limit: 60 } })
@ApiScopes('orders:read')
export class ExternalOrdersController extends BaseController {
  constructor(private readonly orders: OrdersService) {
    super();
  }

  @Get()
  async list(
    @KeyCompanyId() companyId: string,
    @KeyStoreId() storeId: string,
    @Query() query: ListOrdersDto,
  ) {
    return this.orders.listOrders(companyId, { ...query, storeId });
  }

  @Get(':id')
  async detail(@KeyCompanyId() companyId: string, @Param('id') id: string) {
    return this.orders.getOrder(companyId, id);
  }
}
