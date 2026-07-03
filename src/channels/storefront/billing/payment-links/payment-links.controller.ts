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
    const link = await this.paymentLinks.getByToken(token);
    const result = await this.paystack.verifyTransaction(
      link.companyId,
      link.storeId,
      reference,
    );
    return result;
  }
}
