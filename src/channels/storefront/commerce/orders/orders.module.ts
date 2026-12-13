import { Module } from '@nestjs/common';
import { DeliveriesModule } from 'src/domains/commerce/deliveries/deliveries.module';
import { StorefrontOrdersController } from './storefront-orders.controller';
import { StorefrontTrackingController } from './storefront-tracking.controller';

@Module({
  imports: [DeliveriesModule],
  controllers: [StorefrontOrdersController, StorefrontTrackingController],
})
export class StorefrontOrdersModule {}
