import {
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import { BaseController } from 'src/infrastructure/interceptor/base.controller';
import { StripeService } from 'src/domains/billing/payment/services/stripe.service';
import { BookingCheckoutService } from 'src/domains/booking-checkout/services/booking-checkout.service';

@Controller('webhooks/stripe/checkout')
export class StripeCheckoutWebhookController extends BaseController {
  constructor(
    private readonly stripe: StripeService,
    private readonly bookingCheckout: BookingCheckoutService,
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

    // Same resolution order as the payment-links Stripe webhook: read
    // companyId/storeId/orderId from the (still-unvalidated) metadata
    // first, since constructEvent needs a per-store secret to validate
    // against, then validate before trusting anything else in the event.
    const unsafeEvent = JSON.parse(rawBody.toString('utf8'));
    const unsafeSession = unsafeEvent?.data?.object ?? {};
    const companyId: string | null = unsafeSession?.metadata?.companyId ?? null;
    const storeId: string | null = unsafeSession?.metadata?.storeId ?? null;

    if (!companyId || !storeId) return { received: true };

    let event;
    try {
      event = await this.stripe.constructWebhookEvent(
        companyId,
        storeId,
        rawBody,
        signature,
      );
    } catch {
      return { received: true };
    }

    if (event.type !== 'checkout.session.completed') {
      return { received: true };
    }

    const session = event.data.object as { id: string };

    // verifyAndSyncOrder is idempotent on providerRef (the PaymentIntent
    // id), so it's harmless if the frontend's own verify call already
    // finalized this payment — this webhook exists for the case where it
    // hasn't (customer closed the tab before the redirect completed).
    const result = await this.stripe.verifyAndSyncOrder(
      companyId,
      storeId,
      session.id,
    );

    if (result?.orderId) {
      await this.bookingCheckout
        .confirmAppointmentForOrder(companyId, result.orderId as string)
        .catch((err) =>
          console.error(
            'confirmAppointmentForOrder failed after stripe webhook:',
            err,
          ),
        );
    }

    return { received: true };
  }
}
