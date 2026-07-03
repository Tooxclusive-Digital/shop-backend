import { Module } from '@nestjs/common';
import { AbandonedCartsController } from './abandoned-carts.controller';
import { CartModule } from 'src/domains/commerce/cart/cart.module';
import { GuardsModule } from '../../common/guards/guards.module';

@Module({
  imports: [GuardsModule, CartModule],
  controllers: [AbandonedCartsController],
})
export class AdminAbandonedCartsModule {}
