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

type StripeConfig = {
  publishableKey?: string | null;
  secretKey?: string | null;
  webhookSecret?: string | null;
};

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

  private async getSecretKey(companyId: string, storeId: string) {
    const method = await this.getStoreStripeMethod(companyId, storeId);
    const config = (method.config ?? {}) as StripeConfig;

    if (!config.secretKey) {
      throw new BadRequestException(
        'Stripe secret key is missing for this store',
      );
    }

    return { method, config, secretKey: config.secretKey };
  }

  private async getClient(companyId: string, storeId: string) {
    const { config, secretKey } = await this.getSecretKey(companyId, storeId);
    return { config, client: new Stripe(secretKey) };
  }

  private toSubunit(amount: number) {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException('Amount must be greater than 0');
    }
    // Stripe expects amount in the lowest currency unit
    return Math.round(amount * 100);
  }

  async getPublicCheckoutConfig(companyId: string, storeId: string) {
    const method = await this.getStoreStripeMethod(companyId, storeId);
    const config = (method.config ?? {}) as StripeConfig;

    return {
      provider: 'stripe',
      publishableKey: config.publishableKey ?? null,
    };
  }

  async createCheckoutSession(input: CreateCheckoutSessionInput) {
    const { client } = await this.getClient(input.companyId, input.storeId);

    try {
      const session = await client.checkout.sessions.create({
        mode: 'payment',
        payment_method_types: ['card'],
        line_items: [
          {
            price_data: {
              currency: (input.currency ?? 'USD').toLowerCase(),
              unit_amount: this.toSubunit(input.amount),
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

    const { client } = await this.getClient(companyId, storeId);
    const session = await client.checkout.sessions.retrieve(sessionId);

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
   * validator. Needs the per-store webhookSecret from config. */
  async constructWebhookEvent(
    companyId: string,
    storeId: string,
    rawBody: Buffer | string,
    signature: string,
  ): Promise<Stripe.Event> {
    const { config, client } = await this.getClient(companyId, storeId);

    if (!config.webhookSecret) {
      throw new BadRequestException(
        'Stripe webhook secret is missing for this store',
      );
    }

    return client.webhooks.constructEvent(
      rawBody,
      signature,
      config.webhookSecret,
    );
  }
}
