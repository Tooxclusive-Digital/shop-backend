// src/domains/notification/email/services/subscription-notification.service.ts
import { Injectable, Logger } from '@nestjs/common';
import { ResendProvider } from '../resend.provider';
import { subscriptionTrialEndingHtml } from '../templates/subscription-trial-ending.html';
import { subscriptionTrialEndedHtml } from '../templates/subscription-trial-ended.html';
import { subscriptionPastDueHtml } from '../templates/subscription-past-due.html';
import { subscriptionInvoiceHtml } from '../templates/subscription-invoice.html';
import type { BillingProvider } from 'src/infrastructure/drizzle/schema/enum.schema';
import { format } from 'date-fns';

const FROM = 'SalesCenta <billing@salescenta.com>';

const BILLING_URL = process.env.CLIENT_DASHBOARD_URL
  ? `${process.env.CLIENT_DASHBOARD_URL}/billing`
  : 'https://app.salescenta.com/billing';

const PLANS_URL = process.env.CLIENT_DASHBOARD_URL
  ? `${process.env.CLIENT_DASHBOARD_URL}/billing/plans`
  : 'https://app.salescenta.com/billing/plans';

@Injectable()
export class SubscriptionNotificationService {
  private readonly logger = new Logger(SubscriptionNotificationService.name);

  constructor(private readonly resend: ResendProvider) {}

  // ── Trial ending reminder ─────────────────────────────────
  async sendTrialEnding(input: {
    email: string;
    ownerName: string;
    companyName: string;
    daysLeft: number;
    trialEndsAt: Date;
  }): Promise<void> {
    const subject =
      input.daysLeft <= 1
        ? 'Your SalesCenta trial ends today'
        : `Your SalesCenta trial ends in ${input.daysLeft} days`;

    try {
      await this.resend.client.emails.send({
        to: input.email,
        from: FROM,
        subject,
        html: subscriptionTrialEndingHtml({
          companyName: input.companyName,
          ownerName: input.ownerName,
          daysLeft: input.daysLeft,
          trialEndsAt: format(input.trialEndsAt, 'MMM d, yyyy'),
          upgradePlanUrl: PLANS_URL,
        }),
      });

      this.logger.log(
        `[SubscriptionNotification] Trial ending sent to ${input.email} — ${input.daysLeft} days left`,
      );
    } catch (error: any) {
      this.logger.error(
        `[SubscriptionNotification] Failed to send trial ending to ${input.email}`,
        error,
      );
    }
  }

  // ── Trial ended (post-expiry) ─────────────────────────────
  // Sent once, the day the trial actually lapses. Without this the last
  // thing a merchant hears is the 1-day warning, and they discover the
  // lockout by walking into it.
  async sendTrialEnded(input: {
    email: string;
    ownerName: string;
    companyName: string;
    storeUrl?: string | null;
  }): Promise<void> {
    try {
      await this.resend.client.emails.send({
        to: input.email,
        from: FROM,
        subject: 'Your SalesCenta trial has ended',
        html: subscriptionTrialEndedHtml({
          companyName: input.companyName,
          ownerName: input.ownerName,
          storeUrl: input.storeUrl,
          upgradePlanUrl: PLANS_URL,
        }),
      });

      this.logger.log(
        `[SubscriptionNotification] Trial ended sent to ${input.email}`,
      );
    } catch (error: any) {
      this.logger.error(
        `[SubscriptionNotification] Failed to send trial ended to ${input.email}`,
        error,
      );
    }
  }

  // ── Subscription invoice with direct payment link ─────────
  async sendSubscriptionInvoice(input: {
    email: string;
    ownerName: string;
    companyName: string;
    planName: string;
    amountNGN: number;
    period: string;
    daysUntilExpiry: number;
  }): Promise<void> {
    try {
      await this.resend.client.emails.send({
        to: input.email,
        from: FROM,
        subject: `Invoice: ${input.planName} subscription — ${input.period}`,
        html: subscriptionInvoiceHtml({ ...input, billingUrl: BILLING_URL }),
      });

      this.logger.log(
        `[SubscriptionNotification] Invoice sent to ${input.email} — ${input.planName} ${input.period}`,
      );
    } catch (error: any) {
      this.logger.error(
        `[SubscriptionNotification] Failed to send invoice to ${input.email}`,
        error,
      );
    }
  }

  // ── Past due reminder ─────────────────────────────────────
  async sendPastDue(input: {
    email: string;
    ownerName: string;
    companyName: string;
    planName: string;
    daysUntilExpiry: number;
    /** An automatic Paystack renewal was declined. */
    cardDeclined?: boolean;
    /** Who charges them: Apple and Google payers sort it out over there. */
    billedBy?: BillingProvider;
  }): Promise<void> {
    try {
      await this.resend.client.emails.send({
        to: input.email,
        from: FROM,
        subject: input.cardDeclined
          ? "We couldn't charge your card for SalesCenta"
          : 'Your SalesCenta subscription needs attention',
        html: subscriptionPastDueHtml({
          companyName: input.companyName,
          ownerName: input.ownerName,
          planName: input.planName,
          fixPaymentUrl: BILLING_URL,
          daysUntilExpiry: input.daysUntilExpiry,
          cardDeclined: input.cardDeclined,
          billedBy: input.billedBy,
        }),
      });

      this.logger.log(
        `[SubscriptionNotification] Past due sent to ${input.email} — ${input.daysUntilExpiry} days until expiry`,
      );
    } catch (error: any) {
      this.logger.error(
        `[SubscriptionNotification] Failed to send past due to ${input.email}`,
        error,
      );
    }
  }
}
