import { Controller, Headers, Post, Req } from '@nestjs/common';
import Stripe = require('stripe');

import { StripeService } from 'src/domains/billing/payment/services/stripe.service';
import { StripeConnectService } from 'src/domains/billing/payment/services/stripe-connect.service';

/**
 * Platform-level Connect webhook.
 *
 * Distinct from the checkout webhook: this one handles *account lifecycle*
 * rather than payments. It's how a merchant who finishes (or fails) Stripe's
 * onboarding becomes chargeable without anyone reloading the settings page —
 * Stripe pushes `account.updated` when capabilities change, including hours
 * or days later when a document review completes.
 *
 * Register the endpoint in the Stripe dashboard with "Events on Connected
 * accounts" enabled; its signing secret is STRIPE_CONNECT_WEBHOOK_SECRET.
 */
@Controller('webhooks/stripe/connect')
export class StripeConnectWebhookController {
  constructor(
    private readonly stripe: StripeService,
    private readonly connect: StripeConnectService,
  ) {}

  @Post()
  async handleWebhook(
    @Req() req: any,
    @Headers('stripe-signature') signature: string,
  ) {
    const rawBody: Buffer = req.rawBody;

    let event: Stripe.Event;
    try {
      event = this.stripe.constructConnectWebhookEvent(rawBody, signature);
    } catch {
      // Always 200 — a rejected signature must not make Stripe retry.
      return { received: true };
    }

    if (event.type !== 'account.updated') {
      return { received: true };
    }

    const account = event.data.object as Stripe.Account;

    // Connect events carry the connected account id rather than our own ids.
    // The account's metadata holds companyId/storeId (set at creation), but
    // fall back to a config lookup for accounts created before that, or if
    // metadata was cleared in the Stripe dashboard.
    const companyId = account.metadata?.companyId ?? null;
    const storeId = account.metadata?.storeId ?? null;

    if (companyId && storeId) {
      await this.connect.applyAccount(companyId, storeId, account);
      return { received: true };
    }

    const resolved = await this.connect.findStoreByAccountId(account.id);
    if (resolved) {
      await this.connect.applyAccount(
        resolved.companyId,
        resolved.storeId,
        account,
      );
    }

    return { received: true };
  }
}
