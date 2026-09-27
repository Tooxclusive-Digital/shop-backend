import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import Stripe = require('stripe');
import { and, eq } from 'drizzle-orm';

import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import {
  orders,
  paymentMethods,
  stores,
} from 'src/infrastructure/drizzle/schema';
import { PaymentService } from './payment.service';
import { OrderPaidAdminNotificationService } from 'src/domains/notification/email/services/order-paid.service';
import { StripeConnectService } from './stripe-connect.service';
import {
  calculateApplicationFeeMinor,
  getConnectThinEventSecret,
  getConnectWebhookSecret,
  getPlatformPublishableKey,
  getPlatformSecretKey,
} from './stripe-connect.config';

/**
 * Under Connect the merchant holds no credentials — see
 * StripeConnectConfig in stripe-connect.service.ts for the stored shape.
 * The platform's own key and webhook secret come from env instead.
 */

type CreateCheckoutSessionInput = {
  companyId: string;
  storeId: string;
  amount: number; // major unit, e.g. 50.00 USD
  currency?: string; // default USD
  reference: string;
  metadata?: Record<string, string>;
  customerEmail?: string;
  successUrl: string;
  cancelUrl: string;
  productName: string;
};

@Injectable()
export class StripeService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DbType,
    private readonly payment: PaymentService,
    private readonly orderPaidAdmin: OrderPaidAdminNotificationService,
    private readonly connect: StripeConnectService,
  ) {}

  private async getStoreStripeMethod(companyId: string, storeId: string) {
    const rows = await this.db
      .select()
      .from(paymentMethods)
      .where(
        and(
          eq(paymentMethods.companyId, companyId),
          eq(paymentMethods.storeId, storeId),
          eq(paymentMethods.method, 'gateway'),
          eq(paymentMethods.provider, 'stripe'),
        ),
      )
      .limit(1)
      .execute();

    const row = rows?.[0];
    if (!row) {
      throw new NotFoundException('Stripe is not configured for this store');
    }

    if (!row.isEnabled) {
      throw new BadRequestException('Stripe is disabled for this store');
    }
    return row;
  }

  /**
   * Under Connect there is exactly one Stripe client — the platform's. The
   * merchant is identified per-call by their connected account id rather
   * than by swapping in their secret key, which is what the old per-store
   * key model did.
   *
   * Still asserts the method row is enabled first, so a store that has
   * switched Stripe off at checkout can't be charged through.
   */
  private async getClient(companyId: string, storeId: string) {
    await this.getStoreStripeMethod(companyId, storeId);
    const accountId = await this.connect.requireAccountId(companyId, storeId);

    return { client: new Stripe(getPlatformSecretKey()), accountId };
  }

  private toSubunit(amount: number) {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException('Amount must be greater than 0');
    }
    // Stripe expects amount in the lowest currency unit
    return Math.round(amount * 100);
  }

  async getPublicCheckoutConfig(companyId: string, storeId: string) {
    await this.getStoreStripeMethod(companyId, storeId);
    const config = await this.connect.getConfig(companyId, storeId);

    // The publishable key is the *platform's* now, not the merchant's —
    // Stripe.js is initialised against the platform and told which
    // connected account the payment is for.
    return {
      provider: 'stripe',
      publishableKey: getPlatformPublishableKey(),
      connectedAccountId: config.accountId ?? null,
    };
  }

  async createCheckoutSession(input: CreateCheckoutSessionInput) {
    const { client, accountId } = await this.getClient(
      input.companyId,
      input.storeId,
    );

    const amountMinor = this.toSubunit(input.amount);
    // The platform's cut. Taken as a destination charge so funds settle to
    // the merchant's connected account and only the fee lands with us.
    const applicationFeeMinor = calculateApplicationFeeMinor(amountMinor);

    try {
      const session = await client.checkout.sessions.create({
        mode: 'payment',
        payment_method_types: ['card'],
        payment_intent_data: {
          application_fee_amount: applicationFeeMinor,
          // Makes the connected account the merchant of record, which is
          // what shifts Stripe's own processing fee onto them. Without
          // this the platform absorbs it and a 2.5% all-in cut runs at a
          // loss on every transaction.
          on_behalf_of: accountId,
          transfer_data: { destination: accountId },
        },
        line_items: [
          {
            price_data: {
              currency: (input.currency ?? 'USD').toLowerCase(),
              unit_amount: amountMinor,
              product_data: { name: input.productName },
            },
            quantity: 1,
          },
        ],
        customer_email: input.customerEmail,
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
        metadata: {
          reference: input.reference,
          companyId: input.companyId,
          storeId: input.storeId,
          ...(input.metadata ?? {}),
        },
      });

      return {
        status: true,
        message: 'Checkout session created',
        data: {
          checkoutUrl: session.url,
          sessionId: session.id,
          reference: input.reference,
        },
      };
    } catch (error: any) {
      console.error('Stripe createCheckoutSession failed:', {
        message: error?.message,
      });
      throw new BadRequestException(
        error?.message ?? 'Failed to create Stripe checkout session',
      );
    }
  }

  async verifySession(companyId: string, storeId: string, sessionId: string) {
    if (!sessionId) {
      throw new BadRequestException('sessionId is required');
    }

    const { client, accountId } = await this.getClient(companyId, storeId);
    // A session created on a connected account is only readable in that
    // account's context — retrieving it with the bare platform client
    // returns a "no such session" error.
    const session = await client.checkout.sessions.retrieve(
      sessionId,
      undefined,
      { stripeAccount: accountId },
    );

    return {
      provider: 'stripe',
      verified: session.payment_status === 'paid',
      reference: session.metadata?.reference ?? session.id,
      sessionId: session.id,
      paymentIntentId:
        typeof session.payment_intent === 'string'
          ? session.payment_intent
          : (session.payment_intent?.id ?? null),
      status: session.payment_status,
      amount:
        typeof session.amount_total === 'number'
          ? session.amount_total / 100
          : null,
      currency: session.currency?.toUpperCase() ?? null,
      paidAt:
        session.payment_status === 'paid' ? new Date().toISOString() : null,
      customerEmail: session.customer_details?.email ?? null,
      raw: session,
    };
  }

  async verifyAndSyncOrder(
    companyId: string,
    storeId: string,
    sessionId: string,
  ) {
    const result = await this.verifySession(companyId, storeId, sessionId);

    const orderId = result.raw?.metadata?.orderId ?? null;

    if (!orderId) {
      throw new BadRequestException('Unable to resolve order from payment');
    }

    const [order] = await this.db
      .select()
      .from(orders)
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .execute();

    if (!order) {
      throw new NotFoundException('Order not found for this payment');
    }

    if (result.verified) {
      const finalizeResult = await this.payment.finalizeGatewayPaymentForOrder({
        companyId,
        storeId,
        orderId: (order.id as string) ?? null,
        provider: 'stripe',
        providerRef: result.paymentIntentId ?? result.sessionId,
        providerEventId: null,
        amountMinor: Math.round(Number(result.amount ?? 0) * 100),
        currency: result.currency ?? 'USD',
        paidAt: result.paidAt ?? null,
        meta: {
          customerEmail: result.customerEmail ?? null,
          raw: result.raw ?? null,
        },
        confirmedByUserId: null,
      });

      // A booking order's deposit payment finalizes successfully here but
      // doesn't fully pay the order — orderFullyPaid is false in that
      // case, and the "order paid" admin email below must not fire yet.
      // Idempotent-replay results don't carry this field; default to true
      // there to preserve existing behavior exactly.
      const orderFullyPaid = (finalizeResult as any).orderFullyPaid !== false;

      if (orderFullyPaid) {
        const [store] = await this.db
          .select()
          .from(stores)
          .where(and(eq(stores.companyId, companyId), eq(stores.id, storeId)))
          .limit(1)
          .execute();

        const adminEmails: string[] = [store?.storeEmail].filter(
          Boolean,
        ) as string[];

        if (adminEmails.length === 0) {
          console.warn(
            'verifyAndSyncOrder (stripe): no admin email to send to — store.storeEmail is empty',
            { companyId, storeId },
          );
        }

        await Promise.all(
          adminEmails.map((toEmail) =>
            this.orderPaidAdmin
              .sendOrderPaidAdminEmail({
                toEmail,
                orderId: order.id as string,
                reference: result.reference,
                amount: result.amount,
                currency: result.currency ?? 'USD',
                channel: 'stripe',
                paidAt: result.paidAt ?? null,
                storeName: store?.name ?? undefined,
              })
              .catch((err) =>
                console.error(
                  `Failed to send admin order-paid email to ${toEmail}:`,
                  err,
                ),
              ),
          ),
        );
      }
    }

    return {
      ...result,
      orderId: order.id,
    };
  }

  /** Stripe uses its own signed-event scheme (constructEvent), structurally
   * different from Paystack's raw HMAC-SHA512 — can't share a signature
   * validator.
   *
   * Under Connect there is a single platform-level webhook endpoint with one
   * signing secret, instead of a per-store secret the merchant pasted in:
   * every connected account's events arrive here, tagged with the account
   * they belong to. Verification therefore needs no store context at all —
   * which is also what lets the controller verify *before* trusting any
   * field in the payload to decide whose event it is. */
  constructConnectWebhookEvent(
    rawBody: Buffer | string,
    signature: string,
  ): Stripe.Event {
    const client = new Stripe(getPlatformSecretKey());
    return client.webhooks.constructEvent(
      rawBody,
      signature,
      getConnectWebhookSecret(),
    );
  }

  /**
   * Verifies and parses a Connect *thin* event — the only kind Stripe sends
   * for Accounts v2 (see StripeConnectService.createOnboardingLink for why
   * this platform is on v2). Distinct from constructConnectWebhookEvent
   * above: v1's account.updated carries the full Account object inline;
   * v2's notifications carry only a related_object pointer, verified via a
   * different method on the client (parseEventNotification, not
   * webhooks.constructEvent) and a different signing secret — Stripe issues
   * event destinations their own secret, separate from the classic Connect
   * webhook endpoint's.
   *
   * Same platform-level, single-endpoint-for-every-connected-account model
   * as the v1 path: verification needs no store context, so the controller
   * can verify before trusting anything in the payload.
   */
  parseConnectThinEvent(
    rawBody: Buffer | string,
    signature: string,
  ): Stripe.V2.Core.EventNotification {
    const client = new Stripe(getPlatformSecretKey());
    return client.parseEventNotification(
      rawBody instanceof Buffer ? rawBody.toString('utf8') : rawBody,
      signature,
      getConnectThinEventSecret(),
    );
  }
}
