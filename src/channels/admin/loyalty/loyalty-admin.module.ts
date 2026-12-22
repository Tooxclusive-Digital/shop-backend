import { Module } from '@nestjs/common';
import { LoyaltyController } from './loyalty.controller';
import { LoyaltyModule } from 'src/domains/loyalty/loyalty.module';
import { OrdersModule } from 'src/domains/commerce/orders/orders.module';

@Module({
  imports: [LoyaltyModule, OrdersModule],
  controllers: [LoyaltyController],
})
export class LoyaltyAdminModule {}
