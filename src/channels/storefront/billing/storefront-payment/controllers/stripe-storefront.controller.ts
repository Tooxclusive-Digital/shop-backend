import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';

import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { StorefrontGuard } from 'src/channels/storefront/common/guard/storefront.guard';
import { CurrentCompanyId } from 'src/channels/storefront/common/decorators/current-company-id.decorator';
import { CurrentStoreId } from 'src/channels/storefront/common/decorators/current-store.decorator';
import { StripeService } from 'src/domains/billing/payment/services/stripe.service';
import { BookingCheckoutService } from 'src/domains/booking-checkout/services/booking-checkout.service';

@Controller('payments/stripe')
@UseGuards(StorefrontGuard)
export class StripeStorefrontController extends BaseController {
  constructor(
    private readonly stripeService: StripeService,
    private readonly bookingCheckout: BookingCheckoutService,
  ) {
    super();
  }

  // --------------------------------------------------------
  // Get Stripe checkout config (public safe config)
  // --------------------------------------------------------

  @Get('/public/config')
  @SetMetadata('permissions', ['payments.read'])
  async getConfig(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
  ) {
    // Not wrapped in { data } — BaseController's ResponseInterceptor
    // already envelopes every return value as { status, data }.
    return this.stripeService.getPublicCheckoutConfig(companyId, storeId);
  }

  // --------------------------------------------------------
  // Create a hosted Checkout Session — customer is redirected to
  // checkout.stripe.com, which carries more trust weight for a real-money
  // payment surface than an embedded form, at the cost of leaving the site
  // (same trade-off Paystack's redirect used to have, before it was
  // replaced with a popup — Stripe Checkout has no popup mode).
  // --------------------------------------------------------

  @Post('/public/initialize')
  @SetMetadata('permissions', ['payments.write'])
  async initialize(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Body()
    dto: {
      amount: number;
      currency?: string;
      reference: string;
      metadata?: Record<string, string>;
      customerEmail?: string;
      successUrl: string;
      cancelUrl: string;
      productName: string;
    },
  ) {
    if (!dto?.reference) {
      throw new BadRequestException('reference is required');
    }

    if (!dto?.amount || Number(dto.amount) <= 0) {
      throw new BadRequestException('amount must be greater than 0');
    }

    if (!dto?.successUrl || !dto?.cancelUrl) {
      throw new BadRequestException('successUrl and cancelUrl are required');
    }

    return this.stripeService.createCheckoutSession({
      companyId,
      storeId,
      amount: Number(dto.amount),
      currency: dto.currency ?? 'USD',
      reference: dto.reference,
      metadata: dto.metadata,
      customerEmail: dto.customerEmail,
      successUrl: dto.successUrl,
      cancelUrl: dto.cancelUrl,
      productName: dto.productName,
    });
  }

  // --------------------------------------------------------
  // Verify a Checkout Session after the customer is redirected back
  // --------------------------------------------------------

  @Get('/public/verify/:sessionId')
  @SetMetadata('permissions', ['payments.read'])
  async verify(
    @CurrentCompanyId() companyId: string,
    @CurrentStoreId() storeId: string,
    @Param('sessionId') sessionId: string,
  ) {
    if (!sessionId) {
      throw new BadRequestException('sessionId is required');
    }

    const result = await this.stripeService.verifyAndSyncOrder(
      companyId,
      storeId,
      sessionId,
    );

    if (result?.orderId) {
      await this.bookingCheckout
        .confirmAppointmentForOrder(companyId, result.orderId as string)
        .catch((err) =>
          console.error(
            'confirmAppointmentForOrder failed after stripe verify:',
            err,
          ),
        );
    }

    return result;
  }
}
