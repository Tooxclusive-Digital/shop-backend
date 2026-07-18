import {
  Controller,
  Get,
  Patch,
  Post,
  Delete,
  Param,
  Body,
  UseGuards,
  Query,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { UpdateCustomerProfileDto } from './dto/update-customer-profile.dto';
import { CreateCustomerAddressDto } from './dto/create-address.dto';
import { UpdateCustomerAddressDto } from './dto/update-address.dto';
import { RegisterCustomerDto } from './dto/register-customer.dto';
import { LoginCustomerDto } from './dto/login-customer.dto';
import { RefreshCustomerTokenDto } from 'src/domains/customers/dto/refresh-customer-token.dto';
import { StorefrontGuard } from '../common/guard/storefront.guard';
import { CustomersService } from 'src/domains/customers/customers.service';
import { CustomerAuthService } from 'src/domains/customers/customer-auth.service';
import { GoogleCustomerAuthService } from 'src/domains/customers/google-customer-auth.service';
import {
  GoogleOAuthExchangeDto,
  GoogleOAuthRedeemDto,
} from './dto/google-oauth.dto';
import { LoyaltyService } from 'src/domains/loyalty/loyalty.service';
import { CurrentCompanyId } from '../common/decorators/current-company-id.decorator';
import { CustomerJwtGuard } from '../common/guard/customer-jwt.guard';
import { CurrentCustomer } from '../common/decorators/current-customer.decorator';
import { AuthCustomer } from '../common/types/customers';
import { CurrentStoreId } from '../common/decorators/current-store.decorator';

@Controller('storefront/customers')
@UseGuards(StorefrontGuard)
export class CustomersController {
  constructor(
    private readonly customersService: CustomersService,
    private readonly customerAuthService: CustomerAuthService,
    private readonly googleAuth: GoogleCustomerAuthService,
    private readonly loyaltyService: LoyaltyService,
  ) {}

  // -----------------------------
  // Public (API key only)
  // -----------------------------

  // ThrottlerGuard must be applied explicitly here — ThrottlerModule.forRoot
  // alone does not enforce @Throttle.
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @Post('register')
  register(
    @Body() dto: RegisterCustomerDto,
    @CurrentCompanyId() companyId: string,
  ) {
    return this.customerAuthService.register(companyId, dto);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @Post('login')
  login(@Body() dto: LoginCustomerDto, @CurrentCompanyId() companyId: string) {
    return this.customerAuthService.login(companyId, dto);
  }

  // ── Google sign-in (broker exchanges the Google code; the merchant
  //    domain redeems the one-time code for the normal token pair) ──
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @Post('oauth/google/exchange')
  googleExchange(
    @Body() dto: GoogleOAuthExchangeDto,
    @CurrentCompanyId() companyId: string,
  ) {
    return this.googleAuth.exchangeGoogleCode(companyId, dto);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @Post('oauth/google/redeem')
  googleRedeem(
    @Body() dto: GoogleOAuthRedeemDto,
    @CurrentCompanyId() companyId: string,
  ) {
    return this.googleAuth.redeemRedirectCode(companyId, dto.code);
  }

  // ✅ Exchanges a refresh token for a new access/refresh pair — lets the
  // storefront keep the customer signed in past the access token's TTL.
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  @Post('refresh')
  refresh(
    @Body() dto: RefreshCustomerTokenDto,
    @CurrentCompanyId() companyId: string,
  ) {
    return this.customerAuthService.refresh(companyId, dto.refreshToken);
  }

  // -----------------------------
  // Protected (API key + Customer JWT)
  // -----------------------------

  // ✅ Change customer password
  @UseGuards(CustomerJwtGuard)
  @Patch('password')
  updatePassword(
    @CurrentCustomer() customer: AuthCustomer,
    @Body()
    body: {
      currentPassword: string;
      newPassword: string;
    },
    @CurrentCompanyId() companyId: string,
  ) {
    return this.customerAuthService.updatePassword(companyId, customer, {
      currentPassword: body.currentPassword,
      newPassword: body.newPassword,
    });
  }

  @UseGuards(CustomerJwtGuard)
  @Get()
  getProfile(@CurrentCustomer() customer: AuthCustomer) {
    return this.customersService.getProfile(customer);
  }

  @UseGuards(CustomerJwtGuard)
  @Patch()
  updateProfile(
    @CurrentCustomer() customer: AuthCustomer,
    @Body() dto: UpdateCustomerProfileDto,
  ) {
    return this.customersService.updateProfile(customer, dto);
  }

  @UseGuards(CustomerJwtGuard)
  @Get('addresses')
  listAddresses(@CurrentCustomer() customer: AuthCustomer) {
    return this.customersService.listAddresses(customer);
  }

  @UseGuards(CustomerJwtGuard)
  @Post('addresses')
  createAddress(
    @CurrentCustomer() customer: AuthCustomer,
    @Body() dto: CreateCustomerAddressDto,
  ) {
    return this.customersService.createAddress(customer, dto);
  }

  @UseGuards(CustomerJwtGuard)
  @Patch('addresses/:id')
  updateAddress(
    @CurrentCustomer() customer: AuthCustomer,
    @Param('id') id: string,
    @Body() dto: UpdateCustomerAddressDto,
  ) {
    return this.customersService.updateAddress(customer, id, dto);
  }

  @UseGuards(CustomerJwtGuard)
  @Delete('addresses/:id')
  deleteAddress(
    @CurrentCustomer() customer: AuthCustomer,
    @Param('id') id: string,
  ) {
    return this.customersService.deleteAddress(customer, id);
  }

  @UseGuards(CustomerJwtGuard)
  @Get('activity')
  getCustomerActivity(
    @CurrentCustomer() customer: AuthCustomer,
    @CurrentStoreId() storeId: string,
  ) {
    return this.customersService.getCustomerActivityBundle(customer, {
      storeId,
      ordersLimit: 3,
      reviewsLimit: 3,
      quotesLimit: 3,
    });
  }

  @UseGuards(CustomerJwtGuard)
  @Get('orders')
  listMyOrders(
    @CurrentCustomer() customer: AuthCustomer,
    @CurrentStoreId() storeId: string,
    @Query() q: { limit?: string; offset?: string; status?: string },
  ) {
    return this.customersService.listCustomerOrders(customer, storeId, {
      limit: q.limit ? Number(q.limit) : undefined,
      offset: q.offset ? Number(q.offset) : undefined,
      status: q.status,
    });
  }

  @UseGuards(CustomerJwtGuard)
  @Get('products')
  listMyProducts(
    @CurrentCustomer() customer: AuthCustomer,
    @CurrentStoreId() storeId: string,
    @Query() q: { limit?: string; offset?: string },
  ) {
    return this.customersService.listCustomerPurchasedProducts(
      customer,
      storeId,
      {
        limit: q.limit ? Number(q.limit) : undefined,
        offset: q.offset ? Number(q.offset) : undefined,
      },
    );
  }

  @UseGuards(CustomerJwtGuard)
  @Get('reviews')
  listMyReviews(
    @CurrentCustomer() customer: AuthCustomer,
    @CurrentStoreId() storeId: string,
    @Query() q: { limit?: string; offset?: string },
  ) {
    return this.customersService.listCustomerReviews(customer, storeId, {
      limit: q.limit ? Number(q.limit) : undefined,
      offset: q.offset ? Number(q.offset) : undefined,
    });
  }

  // -----------------------------
  // Loyalty / credits
  // -----------------------------

  @UseGuards(CustomerJwtGuard)
  @Get('loyalty/settings')
  getMyLoyaltySettings(@CurrentCustomer() customer: AuthCustomer) {
    return this.loyaltyService.getSettings(customer.companyId);
  }

  @UseGuards(CustomerJwtGuard)
  @Get('loyalty/balance')
  getMyLoyaltyBalance(@CurrentCustomer() customer: AuthCustomer) {
    return this.loyaltyService.getBalance(customer.companyId, customer.id);
  }

  @UseGuards(CustomerJwtGuard)
  @Get('loyalty/ledger')
  getMyLoyaltyLedger(
    @CurrentCustomer() customer: AuthCustomer,
    @Query() q: { limit?: string; offset?: string },
  ) {
    return this.loyaltyService.getLedger(customer.companyId, customer.id, {
      limit: q.limit ? Number(q.limit) : undefined,
      offset: q.offset ? Number(q.offset) : undefined,
    });
  }
}
