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
import { creditsForCycle } from '../billing-cycle';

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
          );
          break;
        }

        this.logger.debug(
          `[SubscriptionWebhook] charge.success — unknown meta type: ${meta?.type}`,
        );
        break;
      }

      // ── Paystack recurring subscriptions ──────────────────
      // We never create one (plans are paid per cycle at checkout), so these
      // can only come from a subscription set up outside our flow, and its
      // metadata would name whichever company the payer chose.
      case 'subscription.create':
      case 'invoice.payment_failed':
      case 'subscription.disable':
        this.logger.warn(
          `[SubscriptionWebhook] Ignoring ${type}: SalesCenta doesn't issue Paystack subscriptions`,
        );
        break;

      default:
        this.logger.debug(`[SubscriptionWebhook] Unhandled event: ${type}`);
    }
  }

  // ── Handle subscription renewal ───────────────────────────
  // Not used directly — renewals come as charge.success with
  // meta.type = 'subscription_payment'
  private async handleSubscriptionRenewal(data: any): Promise<void> {
    const companyId = data?.metadata?.companyId;
    if (!companyId) {
      this.logger.warn('[SubscriptionWebhook] renewal — missing companyId');
      return;
    }

    await this.subscriptions.renew(companyId);

    const sub = await this.subscriptions.getByCompany(companyId);
    if (sub) {
      await this.topUpPlanCredits(companyId, sub.planId, sub.billingCycle);
    }
  }

  // ── Top up plan credits ───────────────────────────────────
  private async topUpPlanCredits(
    companyId: string,
    planId: string,
    billingCycle: BillingCycle,
  ): Promise<void> {
    const plan = await this.plans.getById(planId);
    if (!plan) return;

    const creditsGranted = creditsForCycle(plan, billingCycle);
    if (creditsGranted === 0) return;

    await this.credits.topUp(
      companyId,
      creditsGranted,
      'email',
      `Plan credits — ${plan.name}`,
    );

    this.logger.log(
      `[SubscriptionWebhook] Topped up ${creditsGranted} credits for company ${companyId} — plan: ${plan.name}`,
    );
  }
}
