import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { OrdersService } from 'src/domains/commerce/orders/orders.service';
import { DeliveryTrackingService } from 'src/domains/commerce/deliveries/delivery-tracking.service';
import { StorefrontGuard } from '../../common/guard/storefront.guard';
import { ShopperThrottlerGuard } from '../../common/guard/shopper-throttler.guard';
import { CurrentCompanyId } from '../../common/decorators/current-company-id.decorator';
import { CurrentStoreId } from '../../common/decorators/current-store.decorator';

@Controller('storefront/orders')
@UseGuards(StorefrontGuard)
export class StorefrontOrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly tracking: DeliveryTrackingService,
  ) {}

  @Get(':orderId')
  async getById(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('orderId') orderId: string,
  ) {
    const order = await this.orders.getOrderStorefront(
      companyId,
      storeId,
      orderId,
    );
    // The delivery's steps and tracking number (docs/deliveries/tracking.md).
    // The order page still loads if they can't be read.
    const delivery = await this.tracking
      .forOrder(companyId, storeId, orderId)
      .catch(() => null);
    return { ...order, delivery };
  }

  /** "I've got it", from the order page. */
  @Post(':orderId/received')
  @UseGuards(ShopperThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  received(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.tracking.confirm(companyId, storeId, { orderId });
  }
}
