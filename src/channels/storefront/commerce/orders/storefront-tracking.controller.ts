import { Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { DeliveryTrackingService } from 'src/domains/commerce/deliveries/delivery-tracking.service';
import { StorefrontGuard } from '../../common/guard/storefront.guard';
import { ShopperThrottlerGuard } from '../../common/guard/shopper-throttler.guard';
import { CurrentCompanyId } from '../../common/decorators/current-company-id.decorator';
import { CurrentStoreId } from '../../common/decorators/current-store.decorator';

/**
 * The store's Track page (docs/deliveries/tracking.md): an order found by
 * its tracking number, at this store only, and "I've got it". A number
 * from another store reads as not found.
 */
@Controller('storefront/track')
@UseGuards(StorefrontGuard, ShopperThrottlerGuard)
@Throttle({ default: { limit: 20, ttl: 60_000 } })
export class StorefrontTrackingController {
  constructor(private readonly tracking: DeliveryTrackingService) {}

  @Get(':code')
  track(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('code') code: string,
  ) {
    return this.tracking.byCode(companyId, storeId, code);
  }

  @Post(':code/received')
  received(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('code') code: string,
  ) {
    return this.tracking.confirm(companyId, storeId, { code });
  }
}
