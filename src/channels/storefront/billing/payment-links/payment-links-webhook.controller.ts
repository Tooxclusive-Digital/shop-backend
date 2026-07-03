import {
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { PaymentLinksService } from 'src/domains/billing/payment-links/payment-links.service';
import { PaystackService } from 'src/domains/billing/payment/services/paystack.service';

@Controller('webhooks/paystack/payment-links')
export class PaymentLinksWebhookController extends BaseController {
  constructor(
    private readonly paymentLinks: PaymentLinksService,
    private readonly paystack: PaystackService,
  ) {
    super();
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  async handleWebhook(
    @Req() req: any,
    @Headers('x-paystack-signature') signature: string,
  ) {
    const rawBody: Buffer = req.rawBody;

    const event =
      typeof rawBody === 'string'
        ? JSON.parse(rawBody)
        : JSON.parse(rawBody.toString('utf8'));

    // Only handle successful charges
    if (event?.event !== 'charge.success') {
      return { received: true };
    }

    const data = event.data ?? {};
    const reference: string = data.reference ?? '';
    const metadata = data.metadata ?? {};

    // reference format: pl_{linkId}_{random}
    const paymentLinkId: string | null =
      metadata.paymentLinkId ?? this.extractLinkId(reference);

    if (!paymentLinkId) return { received: true };

    const link = await this.paymentLinks.getByIdRaw(paymentLinkId);
    if (!link) return { received: true };

    // Validate HMAC signature now that we have the store's secret
    const isValid = await this.paystack.validateWebhookForStore(
      rawBody,
      signature,
      link.companyId,
      link.storeId,
    );

    if (!isValid) return { received: true };

    const amountMinor =
      typeof data.amount === 'number'
        ? data.amount
        : Math.round(Number(data.amount ?? 0));

    await this.paymentLinks.recordPayment({
      linkId: link.id,
      companyId: link.companyId,
      storeId: link.storeId,
      providerRef: reference,
      providerEventId: event.id ?? null,
      amountMinor,
      currency: data.currency ?? link.currency,
      paidAt: data.paid_at ?? null,
      email: data.customer?.email ?? null,
      meta: {
        channel: data.channel ?? null,
        gatewayResponse: data.gateway_response ?? null,
        authorization: data.authorization ?? null,
        customer: data.customer ?? null,
      },
    });

    return { received: true };
  }

  private extractLinkId(reference: string): string | null {
    // pl_{uuid}_{random}  →  extract uuid
    const match = reference.match(/^pl_([0-9a-f-]{36})_/);
    return match?.[1] ?? null;
  }
}
