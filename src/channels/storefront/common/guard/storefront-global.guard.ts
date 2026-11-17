import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { CartTokenGuard } from './cart-token.guard';
import { CustomerJwtGuard } from './customer-jwt.guard';
import { StorefrontGuard } from './storefront.guard';
import { CustomerPrimaryGuard } from './customer-primary.guard';
import { OptionalCustomerGuard } from './optional-customer.guard';

@Global()
@Module({
  imports: [JwtModule.register({})], // or registerAsync
  providers: [
    CartTokenGuard,
    CustomerJwtGuard,
    StorefrontGuard,
    CustomerPrimaryGuard,
    OptionalCustomerGuard,
  ],
  exports: [
    CartTokenGuard,
    CustomerJwtGuard,
    StorefrontGuard,
    JwtModule,
    CustomerPrimaryGuard,
    OptionalCustomerGuard,
  ],
})
export class StorefrontGuardsModule {}
