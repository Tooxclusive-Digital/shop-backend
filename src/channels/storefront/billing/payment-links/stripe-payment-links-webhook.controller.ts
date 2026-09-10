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
import { StripeService } from 'src/domains/billing/payment/services/stripe.service';

@Controller('webhooks/stripe/payment-links')
export class StripePaymentLinksWebhookController extends BaseController {
  constructor(
    private readonly paymentLinks: PaymentLinksService,
    private readonly stripe: StripeService,
  ) {
    super();
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  async handleWebhook(
    @Req() req: any,
    @Headers('stripe-signature') signature: string,
  ) {
    const rawBody: Buffer = req.rawBody;

    // Connect removes the chicken-and-egg the Paystack payment-links webhook
    // still has: the signing secret is the platform's, so the signature is
    // verified up front and no unvalidated JSON is parsed to work out which
    // store the event belongs to.
    let event;
    try {
      event = this.stripe.constructConnectWebhookEvent(rawBody, signature);
    } catch {
      return { received: true };
    }

    const paymentLinkId: string | null =
      ((event.data?.object ?? {}) as { metadata?: Record<string, string> })
        ?.metadata?.paymentLinkId ?? null;

    if (!paymentLinkId) return { received: true };

    const link = await this.paymentLinks.getByIdRaw(paymentLinkId);
    if (!link) return { received: true };

    if (event.type !== 'checkout.session.completed') {
      return { received: true };
    }

    const session = event.data.object as {
      id: string;
      payment_intent: string | null;
      payment_status: string;
      amount_total: number | null;
      currency: string | null;
      customer_details?: { email?: string | null } | null;
    };

    if (session.payment_status !== 'paid') {
      return { received: true };
    }

    await this.paymentLinks.recordPayment({
      linkId: link.id,
      companyId: link.companyId,
      storeId: link.storeId,
      provider: 'stripe',
      providerRef: session.payment_intent ?? session.id,
      providerEventId: event.id,
      amountMinor: session.amount_total ?? 0,
      currency: session.currency?.toUpperCase() ?? link.currency,
      paidAt: new Date().toISOString(),
      email: session.customer_details?.email ?? null,
      meta: {
        source: 'webhook',
      },
    });

    return { received: true };
  }
}
