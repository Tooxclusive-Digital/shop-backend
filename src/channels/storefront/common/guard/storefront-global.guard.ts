import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { CartTokenGuard } from './cart-token.guard';
import { CustomerJwtGuard } from './customer-jwt.guard';
import { StorefrontGuard } from './storefront.guard';
import { CustomerPrimaryGuard } from './customer-primary.guard';
import { OptionalCustomerGuard } from './optional-customer.guard';
import { ShopOpenGuard } from './shop-open.guard';
import { StorefrontConfigModule } from 'src/domains/storefront-config/storefront-config.module';

@Global()
@Module({
  // StorefrontConfigModule brings SampleShopService to every storefront
  // controller.
  imports: [JwtModule.register({}), StorefrontConfigModule],
  providers: [
    CartTokenGuard,
    CustomerJwtGuard,
    StorefrontGuard,
    CustomerPrimaryGuard,
    OptionalCustomerGuard,
    ShopOpenGuard,
  ],
  exports: [
    CartTokenGuard,
    CustomerJwtGuard,
    StorefrontGuard,
    JwtModule,
    StorefrontConfigModule,
    CustomerPrimaryGuard,
    OptionalCustomerGuard,
    ShopOpenGuard,
  ],
})
export class StorefrontGuardsModule {}
