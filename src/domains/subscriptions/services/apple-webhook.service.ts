// src/domains/subscriptions/services/apple-webhook.service.ts
import { Injectable, Logger } from '@nestjs/common';
import {
  NotificationTypeV2,
  type ResponseBodyV2DecodedPayload,
  type JWSTransactionDecodedPayload,
} from '@apple/app-store-server-library';
import { AppleIapService } from './apple-iap.service';
import { AppleSubscriptionPaymentService } from './apple-subscription-payment.service';
import { CompanySubscriptionsService } from './company-subscriptions.service';
import { SubscriptionPlansService } from './subscription-plans.service';
import { CreditService } from 'src/domains/subscriptions/credits/credits.service';
import { creditsForCycle } from '../billing-cycle';
import { BillingCycle } from 'src/infrastructure/drizzle/schema/enum.schema';

/**
 * Parallel to subscription-webhook.service.ts, but with one structural
 * difference that shapes everything below: Apple identifies the
 * subscriber only by originalTransactionId, never by companyId — so every
 * handler's first move is resolving that back to a row via
 * getByAppleOriginalTransactionId(), which only finds anything for
 * subscribers whose initial purchase went through
 * AppleSubscriptionPaymentService.confirmPurchase() (Phase 2). A
 * notification for anyone else is unresolvable and gets logged + skipped,
 * not thrown — Apple retries on non-2xx, and there's nothing a retry
 * would fix here.
 */
@Injectable()
export class AppleWebhookService {
  private readonly logger = new Logger(AppleWebhookService.name);

  constructor(
    private readonly appleIap: AppleIapService,
    private readonly subscriptions: CompanySubscriptionsService,
    private readonly plans: SubscriptionPlansService,
    private readonly credits: CreditService,
    private readonly payments: AppleSubscriptionPaymentService,
  ) {}

  async processWebhook(
    signedPayload: string,
  ): Promise<ResponseBodyV2DecodedPayload> {
    return this.appleIap.decodeNotification(signedPayload);
  }

  async handleEvent(notification: ResponseBodyV2DecodedPayload): Promise<void> {
    const { notificationType, subtype, data } = notification;

    this.logger.log(
      `[AppleWebhook] Event: ${notificationType}${subtype ? ` (${subtype})` : ''}`,
    );

    if (!data?.signedTransactionInfo) {
      this.logger.debug(
        `[AppleWebhook] ${notificationType} — no signedTransactionInfo, nothing to resolve`,
      );
      return;
    }

    let transaction: JWSTransactionDecodedPayload;
    try {
      transaction = await this.appleIap.verifyTransaction(
        data.signedTransactionInfo,
      );
    } catch (e) {
      this.logger.warn(
        `[AppleWebhook] ${notificationType} — could not verify signedTransactionInfo: ${(e as Error).message}`,
      );
      return;
    }

    const originalTransactionId = transaction.originalTransactionId;
    if (!originalTransactionId) {
      this.logger.warn(
        `[AppleWebhook] ${notificationType} — transaction missing originalTransactionId`,
      );
      return;
    }

    const sub = await this.subscriptions.getByAppleOriginalTransactionId(
      originalTransactionId,
    );
    if (!sub) {
      // Nothing to map to — either the initial purchase never went through
      // confirmPurchase(), or this is a notification for a different app/
      // environment sharing the same webhook URL. Not an error to retry.
      this.logger.warn(
        `[AppleWebhook] ${notificationType} — no subscription found for originalTransactionId ${originalTransactionId}`,
      );
      return;
    }

    const companyId = sub.companyId;

    switch (notificationType) {
      // A lapsed plan paid for again. The app confirms it too, but only
      // once it's next opened, which left a merchant who had paid locked
      // out for hours. confirmPurchase() counts a transaction once, so
      // whichever of the two comes second changes nothing. If it throws,
      // Apple gets a non-2xx and sends this again later.
      case NotificationTypeV2.SUBSCRIBED: {
        // Apple can deliver this days late. By then the period may be over
        // or refunded, and it mustn't switch a plan back on.
        const over =
          !!transaction.revocationDate ||
          (!!transaction.expiresDate && transaction.expiresDate <= Date.now());
        if (over) {
          this.logger.warn(
            `[AppleWebhook] SUBSCRIBED — company ${companyId}, period already over or refunded, no state change`,
          );
          break;
        }
        await this.payments.confirmPurchase(
          companyId,
          data.signedTransactionInfo,
        );
        break;
      }

      case NotificationTypeV2.DID_RENEW: {
        await this.subscriptions.renew(companyId, {
          periodEnd: transaction.expiresDate
            ? new Date(transaction.expiresDate)
            : null,
        });
        const renewed = await this.subscriptions.getByCompany(companyId);
        if (renewed) {
          await this.topUpPlanCredits(
            companyId,
            renewed.planId,
            renewed.billingCycle,
          );
        }
        this.logger.log(
          `[AppleWebhook] Renewed subscription for company ${companyId}`,
        );
        break;
      }

      case NotificationTypeV2.DID_FAIL_TO_RENEW:
        // Billing retry in progress — entitled until the grace period
        // actually expires, so mark past_due rather than cancel/expire.
        await this.subscriptions.markPastDue(companyId);
        this.logger.log(`[AppleWebhook] Marked past_due: ${companyId}`);
        break;

      case NotificationTypeV2.EXPIRED:
      case NotificationTypeV2.GRACE_PERIOD_EXPIRED:
        await this.subscriptions.markExpired(companyId);
        this.logger.log(`[AppleWebhook] Marked expired: ${companyId}`);
        break;

      case NotificationTypeV2.DID_CHANGE_RENEWAL_STATUS:
        // AUTO_RENEW_DISABLED: the subscriber turned off auto-renew in
        // Settings but is still entitled until the current period ends —
        // do NOT cancel immediately. The natural EXPIRED notification
        // handles it when the period actually runs out.
        this.logger.debug(
          `[AppleWebhook] DID_CHANGE_RENEWAL_STATUS (${subtype}) — company ${companyId}, no state change`,
        );
        break;

      case NotificationTypeV2.REFUND:
        // Matches Paystack's behavior: no clawback of credits already
        // granted for the refunded period.
        await this.subscriptions.cancel(companyId, 'Refunded via App Store');
        this.logger.log(`[AppleWebhook] Cancelled (refund): ${companyId}`);
        break;

      case NotificationTypeV2.RENEWAL_EXTENDED:
      case NotificationTypeV2.REVOKE:
        // REVOKE covers Family Sharing revocation — unlikely for a B2B
        // tool, but must not crash if it ever arrives.
        await this.subscriptions.markExpired(companyId);
        this.logger.log(
          `[AppleWebhook] Marked expired (${notificationType}): ${companyId}`,
        );
        break;

      case NotificationTypeV2.PRICE_INCREASE:
        // Apple handles the consent UI natively — nothing for the backend
        // to do beyond visibility.
        this.logger.debug(
          `[AppleWebhook] PRICE_INCREASE — company ${companyId}`,
        );
        break;

      default:
        this.logger.debug(
          `[AppleWebhook] Unhandled notification type: ${notificationType}`,
        );
    }
  }

  private async topUpPlanCredits(
    companyId: string,
    planId: string,
    billingCycle: BillingCycle,
  ): Promise<void> {
    const plan = await this.plans.getById(planId).catch(() => null);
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
      `[AppleWebhook] Topped up ${creditsGranted} credits for company ${companyId} — plan: ${plan.name}`,
    );
  }
}
