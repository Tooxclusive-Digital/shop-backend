import { BadRequestException, Injectable } from '@nestjs/common';
import { isDemoRequest } from 'src/domains/demo/demo-context';
import Stripe = require('stripe');
import { getPlatformSecretKey } from './stripe-platform.config';

export type SalescentaSession = {
  id: string;
  /** Where to send the shopper; null once the session is no longer open. */
  url: string | null;
  /** paid: Stripe has the money. open: still payable. expired/unpaid: not paid. */
  state: 'paid' | 'open' | 'expired' | 'unpaid';
  amountMinor: number;
  currency: string;
  paymentIntentId: string | null;
  paidAt: string | null;
  metadata: Record<string, string>;
  raw: unknown;
};

/**
 * Payments taken on SalesCenta's own Stripe account, with SalesCenta as the
 * seller (docs/sell-abroad/plan.md): a shopper paying in another currency
 * than the store's. No connected account, transfer or application fee —
 * the money is SalesCenta's, and the merchant's naira share is owed to them
 * separately.
 *
 * Uses the platform key (STRIPE_PLATFORM_SECRET_KEY): it's SalesCenta's
 * account. Webhooks for it are account events, not Connect events, so they
 * have their own endpoint and signing secret (STRIPE_WEBHOOK_SECRET).
 */
@Injectable()
export class StripeSalescentaService {
  private client() {
    // The public demo never reaches Stripe (docs/demo/plan.md).
    if (isDemoRequest()) {
      throw new BadRequestException(
        'Card payments are switched off in the demo store.',
      );
    }
    return new Stripe(getPlatformSecretKey());
  }

  async createCheckoutSession(input: {
    amountMinor: number;
    currency: string;
    customerEmail: string;
    productName: string;
    successUrl: string;
    cancelUrl: string;
    metadata: Record<string, string>;
  }): Promise<SalescentaSession> {
    if (!(input.amountMinor > 0)) {
      throw new BadRequestException('Nothing to pay');
    }

    const session = await this.client().checkout.sessions.create({
      mode: 'payment',
      payment_method_types: ['card'],
      customer_email: input.customerEmail,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: input.currency.toLowerCase(),
            unit_amount: input.amountMinor,
            product_data: { name: input.productName },
          },
        },
      ],
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      metadata: input.metadata,
      // On the PaymentIntent too, so the charge can be traced from the
      // Stripe dashboard's payments list, not only from the session.
      payment_intent_data: { metadata: input.metadata },
    });

    return this.toSession(session);
  }

  async retrieveCheckoutSession(sessionId: string): Promise<SalescentaSession> {
    const session = await this.client().checkout.sessions.retrieve(sessionId);
    return this.toSession(session);
  }

  constructWebhookEvent(rawBody: Buffer | string, signature: string) {
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret) {
      throw new BadRequestException(
        'Stripe webhook secret is not configured (STRIPE_WEBHOOK_SECRET missing)',
      );
    }
    return this.client().webhooks.constructEvent(rawBody, signature, secret);
  }

  private toSession(session: Stripe.Checkout.Session): SalescentaSession {
    const state =
      session.payment_status === 'paid' ||
      session.payment_status === 'no_payment_required'
        ? 'paid'
        : session.status === 'open'
          ? 'open'
          : session.status === 'expired'
            ? 'expired'
            : 'unpaid';

    const paymentIntentId =
      typeof session.payment_intent === 'string'
        ? session.payment_intent
        : (session.payment_intent?.id ?? null);

    return {
      id: session.id,
      url: session.url ?? null,
      state,
      amountMinor: session.amount_total ?? 0,
      currency: (session.currency ?? '').toUpperCase(),
      paymentIntentId,
      // A session has no paid-at of its own; the moment we learn it's paid is
      // close enough for the order (Stripe's own record has the exact time).
      paidAt: state === 'paid' ? new Date().toISOString() : null,
      metadata: (session.metadata ?? {}) as Record<string, string>,
      raw: session,
    };
  }
}
