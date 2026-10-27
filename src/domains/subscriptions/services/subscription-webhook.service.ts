// src/domains/subscriptions/services/subscription-webhook.service.ts
import { Injectable, Logger } from '@nestjs/common';
import { CreditTopupService } from './credit-topup.service';
import { CompanySubscriptionsService } from './company-subscriptions.service';
import { CreditService } from 'src/domains/subscriptions/credits/credits.service';
import { SubscriptionPlansService } from './subscription-plans.service';
import { BillingPaystackService } from './billing-paystack.service';
import {
  billingChargeFrom,
  SubscriptionPaymentService,
} from './subscription-payment.service';
import {
  BillingCycle,
  billingCycleEnum,
} from 'src/infrastructure/drizzle/schema/enum.schema';
import {
  isSubscriptionCharge,
  PaystackAutoRenewService,
} from './paystack-auto-renew.service';

function toBillingCycle(value: unknown): BillingCycle {
  return billingCycleEnum.enumValues.includes(value as BillingCycle)
    ? (value as BillingCycle)
    : 'monthly';
}

@Injectable()
export class SubscriptionWebhookService {
  private readonly logger = new Logger(SubscriptionWebhookService.name);

  constructor(
    private readonly topup: CreditTopupService,
    private readonly subscriptions: CompanySubscriptionsService,
    private readonly credits: CreditService,
    private readonly plans: SubscriptionPlansService,
    private readonly billingPaystack: BillingPaystackService,
    private readonly subscriptionPayment: SubscriptionPaymentService,
    private readonly autoRenew: PaystackAutoRenewService,
  ) {}

  // ── Validate + parse webhook ──────────────────────────────
  processWebhook(rawBody: Buffer, signature: string) {
    return this.billingPaystack.processWebhook(rawBody, signature);
  }

  // ── Handle event ──────────────────────────────────────────
  async handleEvent(event: any): Promise<void> {
    const type = event?.event;
    const data = event?.data;

    this.logger.log(`[SubscriptionWebhook] Event: ${type}`);

    switch (type) {
      // ── Credit topup or subscription payment ──────────────
      case 'charge.success': {
        const meta = data?.metadata;

        if (meta?.type === 'credit_topup') {
          await this.topup.confirm(data.reference);
          break;
        }

        // subscription-webhook.service.ts — charge.success subscription_payment branch
        if (meta?.type === 'subscription_payment') {
          const companyId = meta?.companyId;
          const planId = meta?.planId;
          const billingCycle = toBillingCycle(meta?.billingCycle);
          const amountNGN =
            typeof data?.amount === 'number' ? data.amount / 100 : 0;
          const paystackCustomerCode =
            data?.customer?.customer_code ?? undefined; // ← extract

          if (!companyId || !planId) {
            this.logger.warn(
              '[SubscriptionWebhook] subscription_payment — missing companyId or planId',
            );
            break;
          }

          await this.subscriptionPayment.confirm(
            companyId,
            planId,
            billingCycle,
            data.reference,
            amountNGN,
            billingChargeFrom(data),
            paystackCustomerCode, // ← pass through
            {
              card: data?.authorization ?? null,
              consent: meta?.autoRenew === true,
            },
          );
          break;
        }

        // A renewal charged by a Paystack subscription.
        if (isSubscriptionCharge(meta)) {
          await this.autoRenew.onSubscriptionCharge(data);
          break;
        }

        this.logger.debug(
          `[SubscriptionWebhook] charge.success — unknown meta type: ${meta?.type}`,
        );
        break;
      }

      // ── Paystack auto-renewal ─────────────────────────────
      // These carry no metadata; the auto-renew service matches them by
      // subscription code. A renewal sends invoice.create (already paid) or,
      // for a late payment of a failed one, invoice.update.
      case 'invoice.create':
      case 'invoice.update':
        if (data?.paid === true || data?.status === 'success') {
          await this.autoRenew.onInvoicePaid(data);
        }
        break;

      case 'invoice.payment_failed':
        await this.autoRenew.onPaymentFailed(data);
        break;

      case 'subscription.create':
        await this.autoRenew.onCreated(data);
        break;

      case 'subscription.not_renew':
        await this.autoRenew.onNotRenew(data);
        break;

      case 'subscription.disable':
        await this.autoRenew.onDisabled(data);
        break;

      default:
        this.logger.debug(`[SubscriptionWebhook] Unhandled event: ${type}`);
    }
  }
}
