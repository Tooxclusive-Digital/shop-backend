import { Module } from '@nestjs/common';
import { AdminInventoryModule } from './inventory/inventory.module';
import { AdminOrdersModule } from './orders/orders.module';
import { AdminDeliveriesModule } from './deliveries/deliveries.module';
import { AdminQuoteModule } from './quote/quote.module';
import { AdminStoresModule } from './stores/stores.module';
import { AdminAbandonedCartsModule } from './abandoned-carts/abandoned-carts.module';
import { AdminDiscountsModule } from './discounts/discounts.module';

@Module({
  imports: [
    AdminInventoryModule,
    AdminOrdersModule,
    AdminDeliveriesModule,
    AdminQuoteModule,
    AdminStoresModule,
    AdminAbandonedCartsModule,
    AdminDiscountsModule,
  ],
})
export class AdminCommerceModule {}
