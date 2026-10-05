import {
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  Req,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { StripeSalescentaService } from 'src/domains/billing/payment/services/stripe-salescenta.service';
import { CheckoutCardPaymentService } from 'src/domains/commerce/checkout/checkout-card-payment.service';

/**
 * Events from SalesCenta's own Stripe account: storefront checkouts paid in
 * another currency than the store's. An account webhook, not a Connect one,
 * so it has its own endpoint and signing secret (STRIPE_WEBHOOK_SECRET).
 * Subscribe it to checkout.session.completed and
 * checkout.session.async_payment_succeeded.
 *
 * Confirms the checkout payment attempt named in the session's metadata.
 * confirm() is idempotent, so this is harmless when the shopper's browser
 * or the reconcile sweep confirmed it first; it matters when they closed
 * the tab before being sent back.
 */
@Controller('webhooks/stripe/salescenta')
export class StripeSalescentaWebhookController extends BaseController {
  private readonly logger = new Logger(StripeSalescentaWebhookController.name);

  constructor(
    private readonly stripe: StripeSalescentaService,
    private readonly cardPayments: CheckoutCardPaymentService,
  ) {
    super();
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  async handleWebhook(
    @Req() req: any,
    @Headers('stripe-signature') signature: string,
  ) {
    const rawBody: Buffer | undefined = req.rawBody;
    if (!rawBody?.length || !signature) return { received: true };

    // Nothing in the payload is read until the signature proves it's Stripe's.
    let event: { type: string; data?: { object?: any } };
    try {
      event = this.stripe.constructWebhookEvent(rawBody, signature);
    } catch (err) {
      this.logger.warn(
        `[StripeSalescentaWebhook] signature check failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      return { received: true };
    }

    if (
      event.type !== 'checkout.session.completed' &&
      event.type !== 'checkout.session.async_payment_succeeded'
    ) {
      return { received: true };
    }

    const attemptId = event.data?.object?.metadata?.attemptId;
    if (!attemptId) return { received: true };

    const result = await this.cardPayments.confirmById(String(attemptId));
    if (!result) {
      this.logger.error(
        `[StripeSalescentaWebhook] no checkout payment attempt ${attemptId} for session ${event.data?.object?.id}`,
      );
    }
    return { received: true };
  }
}
