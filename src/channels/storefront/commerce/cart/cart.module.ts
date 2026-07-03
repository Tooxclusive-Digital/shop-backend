import { Module } from '@nestjs/common';
import { StorefrontCartController } from './storefront-carts.controller';
import { CartModule } from 'src/domains/commerce/cart/cart.module';

@Module({
  imports: [CartModule],
  controllers: [StorefrontCartController],
})
export class StorefrontCartModule {}
