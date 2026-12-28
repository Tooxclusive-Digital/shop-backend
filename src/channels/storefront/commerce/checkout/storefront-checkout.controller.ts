import {
  Body,
  Controller,
  Get,
  Ip,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CreateCheckoutFromCartDto } from './dto/create-checkout-from-cart.dto';
import { SetCheckoutShippingDto } from './dto/set-checkout-shipping.dto';
import { SetCheckoutPickupDto } from './dto/set-checkout-pickup.dto';
import { CompleteCheckoutDto } from './dto/complete-checkout.dto';
import { StartCardPaymentDto } from './dto/start-card-payment.dto';
import { StartStripePaymentDto } from './dto/start-stripe-payment.dto';
import { CheckoutCardPaymentService } from 'src/domains/commerce/checkout/checkout-card-payment.service';
import { StorefrontGuard } from '../../common/guard/storefront.guard';
import { CheckoutService } from 'src/domains/commerce/checkout/checkout.service';
import { CheckoutPaymentsService } from 'src/domains/commerce/checkout/checkout-payment.service';
import { CartTokenGuard } from '../../common/guard/cart-token.guard';
import { CurrentCompanyId } from '../../common/decorators/current-company-id.decorator';
import { CurrentStoreId } from '../../common/decorators/current-store.decorator';
import { ShopOpenGuard } from '../../common/guard/shop-open.guard';

@Controller('/storefront/checkouts')
@UseGuards(StorefrontGuard)
export class StorefrontCheckoutController {
  constructor(
    private readonly checkout: CheckoutService,
    private readonly checkoutPayments: CheckoutPaymentsService,
    private readonly cardPayments: CheckoutCardPaymentService,
  ) {}

  // --------------------------------
  // Create checkout from cart
  // --------------------------------
  @UseGuards(CartTokenGuard)
  @UseGuards(ShopOpenGuard)
  @Post('from-cart/:cartId')
  createFromCart(
    @CurrentCompanyId() companyId: string,
    @Param('cartId') cartId: string,
    @CurrentStoreId() storeId: string,
    @Body() dto: CreateCheckoutFromCartDto,
    @Ip() ip: string,
  ) {
    return this.checkout.createFromCart(
      companyId,
      storeId,
      cartId,
      dto,
      undefined,
      ip,
    );
  }

  // --------------------------------
  // Get checkout
  // --------------------------------
  @UseGuards(CartTokenGuard)
  @Get(':checkoutId')
  get(
    @CurrentCompanyId() companyId: string,
    @Param('checkoutId') checkoutId: string,
  ) {
    return this.checkout.getCheckout(companyId, checkoutId);
  }

  // --------------------------------
  // Shipping options priced for this checkout
  // (weight bands + free-shipping rules applied)
  // --------------------------------
  @UseGuards(CartTokenGuard)
  @Get(':checkoutId/shipping-options')
  shippingOptions(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('checkoutId') checkoutId: string,
    @Query('state') state?: string,
    @Query('countryCode') countryCode?: string,
  ) {
    return this.checkout.quoteShippingOptions(
      companyId,
      storeId,
      checkoutId,
      state,
      countryCode,
    );
  }

  // --------------------------------
  // Set delivery method: shipping
  // --------------------------------
  @UseGuards(CartTokenGuard)
  @Patch(':checkoutId/shipping')
  setShipping(
    @CurrentCompanyId() companyId: string,
    @Param('checkoutId') checkoutId: string,
    @Body() dto: SetCheckoutShippingDto,
    @Ip() ip: string,
  ) {
    return this.checkout.setShipping(companyId, checkoutId, dto, undefined, ip);
  }

  // --------------------------------
  // Set delivery method: pickup
  // --------------------------------
  @UseGuards(CartTokenGuard)
  @Patch(':checkoutId/pickup')
  setPickup(
    @CurrentCompanyId() companyId: string,
    @Param('checkoutId') checkoutId: string,
    @Body() dto: SetCheckoutPickupDto,
    @Ip() ip: string,
  ) {
    console.log('[checkout] setPickup called', { checkoutId, dto });
    return this.checkout.setPickup(companyId, checkoutId, dto, undefined, ip);
  }

  // --------------------------------
  // Lock checkout (optional)
  // --------------------------------
  @UseGuards(CartTokenGuard)
  @Patch(':checkoutId/lock')
  lock(
    @CurrentCompanyId() companyId: string,
    @Param('checkoutId') checkoutId: string,
    @Body() body: { paymentMethodType?: string } | undefined,
    @Ip() ip: string,
  ) {
    return this.checkout.lock(
      companyId,
      checkoutId,
      undefined,
      ip,
      body?.paymentMethodType,
    );
  }

  // --------------------------------
  // Complete checkout → order
  // --------------------------------
  @UseGuards(CartTokenGuard)
  @Post(':checkoutId/complete')
  complete(
    @CurrentCompanyId() companyId: string,
    @Param('checkoutId') checkoutId: string,
    @Body() dto: CompleteCheckoutDto,
    @Ip() ip: string,
  ) {
    return this.checkout.complete(companyId, checkoutId, dto, undefined, ip);
  }

  // --------------------------------
  // Card payment (Paystack): no order until it's paid
  // --------------------------------
  @UseGuards(ShopOpenGuard)
  @Post(':checkoutId/paystack/start')
  startCardPayment(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('checkoutId') checkoutId: string,
    @Body() dto: StartCardPaymentDto,
  ) {
    return this.cardPayments.start(companyId, storeId, checkoutId, dto);
  }

  // Confirms with Paystack on the way, so it doubles as the shopper's "did it go through?"
  @Get(':checkoutId/paystack/status')
  cardPaymentStatus(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('checkoutId') checkoutId: string,
    @Query('reference') reference: string,
  ) {
    return this.cardPayments.status(
      companyId,
      storeId,
      checkoutId,
      reference ?? '',
    );
  }

  // --------------------------------
  // Card payment (Stripe, to SalesCenta): a shopper paying in another
  // currency than the store's. Same flow as Paystack: no order until paid.
  // --------------------------------

  // The checkout converted into the shopper's currency, for the checkout page.
  @Get(':checkoutId/stripe/quote')
  stripeQuote(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('checkoutId') checkoutId: string,
    @Query('currency') currency: string,
  ) {
    return this.cardPayments.quote(
      companyId,
      storeId,
      checkoutId,
      currency ?? '',
    );
  }

  @UseGuards(ShopOpenGuard)
  @Post(':checkoutId/stripe/start')
  startStripePayment(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('checkoutId') checkoutId: string,
    @Body() dto: StartStripePaymentDto,
  ) {
    return this.cardPayments.startStripe(companyId, storeId, checkoutId, dto);
  }

  // Same as the Paystack status: confirm() asks whichever provider the attempt used.
  @Get(':checkoutId/stripe/status')
  stripePaymentStatus(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('checkoutId') checkoutId: string,
    @Query('reference') reference: string,
  ) {
    return this.cardPayments.status(
      companyId,
      storeId,
      checkoutId,
      reference ?? '',
    );
  }

  // --------------------------------
  // Sync checkout snapshot from cart
  // (items + totals, NO expiry logic)
  // --------------------------------
  @UseGuards(CartTokenGuard)
  @Post(':checkoutId/sync')
  sync(
    @CurrentCompanyId() companyId: string,
    @Param('checkoutId') checkoutId: string,
    @Ip() ip: string,
  ) {
    return this.checkout.syncFromCart(companyId, checkoutId, undefined, ip);
  }

  // --------------------------------
  // ✅ Refresh checkout if expired
  // - returns same checkout if still valid
  // - creates new checkout if expired
  // --------------------------------
  @UseGuards(CartTokenGuard)
  @Post(':checkoutId/refresh')
  refresh(
    @CurrentCompanyId() companyId: string,
    @Param('checkoutId') checkoutId: string,
    @CurrentStoreId() storeId: string,
  ) {
    return this.checkout.refreshCheckout(companyId, checkoutId, storeId);
  }

  // --------------------------------
  // Bank transfer init
  // --------------------------------
  @UseGuards(ShopOpenGuard)
  @Post('bank-transfer/init')
  @UseGuards(StorefrontGuard)
  async initBankTransfer(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Body()
    dto: {
      checkoutId: string;
      customerEmail?: string;
      customerPhone?: string;
    },
  ) {
    const data = await this.checkoutPayments.initBankTransferForCheckout(
      companyId,
      storeId,
      dto,
    );
    return { data };
  }
}
