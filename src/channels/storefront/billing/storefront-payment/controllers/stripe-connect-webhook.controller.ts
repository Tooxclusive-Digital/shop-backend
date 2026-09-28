import { Controller, Headers, Post, Req } from '@nestjs/common';
import Stripe = require('stripe');

import { StripeService } from 'src/domains/billing/payment/services/stripe.service';
import { StripeConnectService } from 'src/domains/billing/payment/services/stripe-connect.service';

/**
 * Platform-level Connect webhook.
 *
 * Distinct from the checkout webhook: this one handles *account lifecycle*
 * rather than payments. It's how a merchant who finishes (or fails) Stripe's
 * onboarding becomes chargeable without anyone reloading the settings page.
 *
 * Accounts v2 (see StripeConnectService.createOnboardingLink) only emits
 * *thin* events — a related_object pointer, not the full Account object
 * inline the way v1's account.updated did — verified and parsed via a
 * different method/secret (StripeService.parseConnectThinEvent, not
 * constructConnectWebhookEvent) and fetched via fetchRelatedObject() rather
 * than read straight off the payload.
 *
 * Register a v2 event destination in the Stripe dashboard (Developers >
 * Webhooks > Add destination > Events from: Connected accounts > Show
 * advanced options > Payload style: Thin) subscribed to
 * v2.core.account[requirements].updated and
 * v2.core.account[configuration.merchant].capability_status_updated; its
 * signing secret is STRIPE_CONNECT_THIN_EVENT_SECRET (a different value
 * from the old STRIPE_CONNECT_WEBHOOK_SECRET — that endpoint can be
 * retired once this one is confirmed working).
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

    let notification: Awaited<
      ReturnType<StripeService['parseConnectThinEvent']>
    >;
    try {
      notification = this.stripe.parseConnectThinEvent(rawBody, signature);
    } catch {
      // Always 200 — a rejected signature must not make Stripe retry.
      return { received: true };
    }

    // A switch (rather than an ||'d boolean) so TypeScript actually narrows
    // `notification` to the specific union member per case — needed to call
    // fetchRelatedObject() below, since EventNotification is a union and
    // that method isn't hoisted to a shared base signature TS can see
    // through an intermediate boolean check.
    let account: Stripe.V2.Core.Account;
    switch (notification.type) {
      case 'v2.core.account[requirements].updated':
      case 'v2.core.account[configuration.merchant].capability_status_updated':
        // The notification is only a pointer — this fetches the actual
        // current Account state (with configuration.merchant/requirements
        // populated), same shape StripeConnectService.applyAccount already
        // expects from syncStatus's own retrieve() call.
        account = await notification.fetchRelatedObject();
        break;
      default:
        return { received: true };
    }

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
