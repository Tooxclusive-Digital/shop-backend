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

@Controller('webhooks/stripe/checkout')
export class StripeCheckoutWebhookController extends BaseController {
  constructor(private readonly stripe: StripeService) {
    super();
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  async handleWebhook(
    @Req() req: any,
    @Headers('stripe-signature') signature: string,
  ) {
    const rawBody: Buffer = req.rawBody;

    // Connect inverts the old order here for the better: the signing secret
    // is the platform's, not a per-store one, so the signature can be
    // verified BEFORE any field of the payload is read. Previously we had to
    // parse unvalidated JSON to find the store whose secret would validate
    // it; now nothing untrusted is touched until the event is proven genuine.
    let event;
    try {
      event = this.stripe.constructConnectWebhookEvent(rawBody, signature);
    } catch {
      return { received: true };
    }

    const session = (event.data?.object ?? {}) as {
      id: string;
      metadata?: Record<string, string> | null;
    };
    const companyId: string | null = session.metadata?.companyId ?? null;
    const storeId: string | null = session.metadata?.storeId ?? null;

    if (!companyId || !storeId) return { received: true };

    if (event.type !== 'checkout.session.completed') {
      return { received: true };
    }

    // verifyAndSyncOrder is idempotent on providerRef (the PaymentIntent
    // id), so it's harmless if the frontend's own verify call already
    // finalized this payment — this webhook exists for the case where it
    // hasn't (customer closed the tab before the redirect completed).
    await this.stripe.verifyAndSyncOrder(companyId, storeId, session.id);

    return { received: true };
  }
}
