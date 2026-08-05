import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { IsEmail, IsOptional, IsString } from 'class-validator';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { PaymentLinksService } from 'src/domains/billing/payment-links/payment-links.service';
import { PaystackService } from 'src/domains/billing/payment/services/paystack.service';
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
  constructor(
    private readonly paymentLinks: PaymentLinksService,
    private readonly paystack: PaystackService,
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
      await this.paymentLinks.recordPayment({
        linkId: link.id,
        companyId: link.companyId,
        storeId: link.storeId,
        providerRef: result.reference,
        amountMinor:
          typeof result.amount === 'number'
            ? Math.round(result.amount * 100)
            : 0,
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
}
