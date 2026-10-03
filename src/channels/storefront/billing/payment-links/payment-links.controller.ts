import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Logger,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { IsEmail, IsOptional, IsString } from 'class-validator';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import {
  chargePaysLink,
  PaymentLinksService,
} from 'src/domains/billing/payment-links/payment-links.service';
import { PaystackService } from 'src/domains/billing/payment/services/paystack.service';
import { StripeService } from 'src/domains/billing/payment/services/stripe.service';
import { nanoid } from 'nanoid';

class InitiatePaymentLinkDto {
  @IsEmail()
  email: string;

  @IsOptional()
  @IsString()
  callbackUrl?: string;
}

@Controller('/storefront/payment-links')
export class StorefrontPaymentLinksController extends BaseController {
  private readonly logger = new Logger(StorefrontPaymentLinksController.name);

  constructor(
    private readonly paymentLinks: PaymentLinksService,
    private readonly paystack: PaystackService,
    private readonly stripe: StripeService,
  ) {
    super();
  }

  @Get(':token')
  getByToken(@Param('token') token: string) {
    return this.paymentLinks.getByToken(token);
  }

  @Get(':token/methods')
  async getMethods(@Param('token') token: string) {
    const link = await this.paymentLinks.getByToken(token);
    return this.paymentLinks.getEnabledMethods(link.companyId, link.storeId);
  }

  @Post(':token/bank-transfer')
  async initBankTransfer(@Param('token') token: string) {
    return this.paymentLinks.initBankTransfer(token);
  }

  @Post(':token/pay')
  async initiatePayment(
    @Param('token') token: string,
    @Body() dto: InitiatePaymentLinkDto,
  ) {
    const link = await this.paymentLinks.getByToken(token);

    const reference = `pl_${link.id}_${nanoid(8)}`;

    const result = await this.paystack.initializeTransaction({
      companyId: link.companyId,
      storeId: link.storeId,
      email: dto.email,
      amount: link.amountMinor / 100,
      currency: link.currency,
      reference,
      callbackUrl: dto.callbackUrl,
      metadata: {
        paymentLinkId: link.id,
        paymentLinkToken: link.token,
        paymentLinkTitle: link.title,
      },
    });

    return result;
  }

  @Get(':token/verify')
  async verifyPayment(
    @Param('token') token: string,
    @Query('reference') reference: string,
  ) {
    // getByToken (not getByIdRaw) here would 403 once maxUses is hit —
    // but the payment that just succeeded is exactly what pushes usedCount
    // to that limit, so this must tolerate a link that's now "used up".
    const link = await this.paymentLinks.getByIdFromToken(token);
    const result = await this.paystack.verifyTransaction(
      link.companyId,
      link.storeId,
      reference,
    );

    // The webhook is the primary path for this (works in production), but
    // it can't reach localhost in dev and isn't guaranteed to arrive
    // promptly even in production — so the verify call that the frontend
    // already relies on to confirm success must also perform the
    // side effect directly, same pattern as verifyAndSyncOrder() for
    // regular checkout. recordPayment is idempotent on providerRef, so a
    // webhook arriving later (or this being called twice) is harmless.
    if (result.verified) {
      const amountMinor =
        typeof result.amount === 'number' ? Math.round(result.amount * 100) : 0;

      // Anyone holding the link can call this, and every split merchant's charges verify on our shared Paystack account.
      if (
        !chargePaysLink(link, {
          reference: result.reference,
          metadata: result.raw?.metadata,
          amountMinor,
          currency: result.currency,
        })
      ) {
        this.logger.error(
          `[PaymentLinks][ALERT] ${result.reference} (${result.currency} ${amountMinor}) was offered as payment for link ${link.id}; refusing it`,
        );
        throw new BadRequestException('This payment is not for this link.');
      }
      await this.paystack.assertPaidToCompany(link.companyId, result.raw);

      await this.paymentLinks.recordPayment({
        linkId: link.id,
        companyId: link.companyId,
        storeId: link.storeId,
        provider: 'paystack',
        providerRef: result.reference,
        amountMinor,
        currency: result.currency ?? link.currency,
        paidAt: result.paidAt,
        email: result.customer?.email ?? null,
        meta: {
          channel: result.channel ?? null,
          gatewayResponse: result.gatewayResponse ?? null,
          authorization: result.authorization ?? null,
          customer: result.customer ?? null,
          source: 'verify',
        },
      });
    }

    return result;
  }

  // --------------------------------------------------------
  // Stripe — separate endpoints since Checkout Session needs a
  // success/cancel URL and a line-item name (only the client knows the
  // current /pay origin), not a shared branch inside the Paystack methods
  // above.
  // --------------------------------------------------------

  @Post(':token/stripe/pay')
  async initiateStripePayment(
    @Param('token') token: string,
    @Body() dto: { successUrl: string; cancelUrl: string },
  ) {
    const link = await this.paymentLinks.getByToken(token);
    const reference = `pl_${link.id}_${nanoid(8)}`;

    return this.stripe.createCheckoutSession({
      companyId: link.companyId,
      storeId: link.storeId,
      amount: link.amountMinor / 100,
      currency: link.currency,
      reference,
      successUrl: dto.successUrl,
      cancelUrl: dto.cancelUrl,
      productName: link.title,
      metadata: {
        paymentLinkId: link.id,
        paymentLinkToken: link.token,
      },
    });
  }

  @Get(':token/stripe/verify')
  async verifyStripePayment(
    @Param('token') token: string,
    @Query('sessionId') sessionId: string,
  ) {
    const link = await this.paymentLinks.getByIdFromToken(token);
    const result = await this.stripe.verifySession(
      link.companyId,
      link.storeId,
      sessionId,
    );

    // Same reasoning as the Paystack verify above: the frontend's verify
    // call must also perform the side effect, since webhooks can't reach
    // localhost and aren't guaranteed prompt. Idempotent on providerRef.
    if (result.verified) {
      await this.paymentLinks.recordPayment({
        linkId: link.id,
        companyId: link.companyId,
        storeId: link.storeId,
        provider: 'stripe',
        providerRef: result.paymentIntentId ?? result.sessionId,
        amountMinor:
          typeof result.amount === 'number'
            ? Math.round(result.amount * 100)
            : 0,
        currency: result.currency ?? link.currency,
        paidAt: result.paidAt,
        email: result.customerEmail ?? null,
        meta: {
          source: 'verify',
        },
      });
    }

    return result;
  }
}
