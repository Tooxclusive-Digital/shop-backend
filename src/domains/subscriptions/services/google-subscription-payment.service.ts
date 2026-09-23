// src/domains/subscriptions/services/google-subscription-payment.service.ts
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { subscriptionInvoices } from 'src/infrastructure/drizzle/schema';
import { GoogleIapService } from './google-iap.service';
import { CompanySubscriptionsService } from './company-subscriptions.service';
import { BillingPaystackService } from './billing-paystack.service';
import { CreditService } from 'src/domains/subscriptions/credits/credits.service';
import { creditsForCycle } from '../billing-cycle';

/**
 * Google's purchase flow is the same shape as Apple's: Play Billing
 * already charged the user client-side before this ever runs, so
 * confirmPurchase() is the entire flow in one call, no separate
 * initiate/verify split. Structural sibling of
 * apple-subscription-payment.service.ts — see that file for the
 * cross-rail conflict reasoning, mirrored here unchanged. The one real
 * difference: Google requires the purchase be acknowledged within 3
 * days of purchase or it is auto-refunded, which has no Apple
 * equivalent and happens at the end of this method.
 */
@Injectable()
export class GoogleSubscriptionPaymentService {
  private readonly logger = new Logger(GoogleSubscriptionPaymentService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly googleIap: GoogleIapService,
    private readonly subscriptions: CompanySubscriptionsService,
    private readonly billingPaystack: BillingPaystackService,
    private readonly credits: CreditService,
  ) {}

  async confirmPurchase(
    companyId: string,
    purchaseToken: string,
  ): Promise<void> {
    // ── Verify the purchase is real and get its authoritative fields ──
    const purchase = await this.googleIap.getPurchase(purchaseToken);
    const { orderId, productId, basePlanId } = purchase;

    // A purchase whose subscription has already lapsed/been revoked
    // should not be activated even if this is the first time we're
    // hearing about it (e.g. a delayed client confirm after the user
    // already cancelled and the period ran out via RTDN first).
    const isCurrentlyEntitled = [
      'SUBSCRIPTION_STATE_ACTIVE',
      'SUBSCRIPTION_STATE_IN_GRACE_PERIOD',
    ].includes(purchase.subscriptionState);

    if (!isCurrentlyEntitled) {
      throw new BadRequestException(
        `Google Play purchase is not in an entitled state (${purchase.subscriptionState}).`,
      );
    }

    // ── Cross-rail conflict ──────────────────────────────────
    // Mirrors AppleSubscriptionPaymentService exactly: Play Billing has
    // already charged the user by the time this runs, so an existing
    // active Paystack subscription is not a hard block — Google wins,
    // activate below, best-effort cancel the old Paystack sub so it
    // does not also keep billing. An existing active GOOGLE subscription
    // is a legitimate re-confirm (app relaunch replaying a queued
    // purchase, a retried confirm after a dropped response), which must
    // succeed idempotently.
    const existing = await this.subscriptions.getByCompany(companyId);
    const hasActivePaystackSub =
      existing &&
      existing.billingProvider === 'paystack' &&
      ['trialing', 'active'].includes(existing.status);

    const { plan, billingCycle } = await this.googleIap.mapProductIdToPlan(
      productId,
      basePlanId,
    );

    const isGoogleToGoogleSwitch =
      existing &&
      existing.billingProvider === 'google' &&
      existing.status === 'active' &&
      existing.planId !== plan.id;

    if (isGoogleToGoogleSwitch) {
      this.logger.log(
        `[GoogleSubscriptionPayment] Plan switch via Google for company ${companyId}: ${existing.planId} -> ${plan.id} (order ${orderId})`,
      );
    }

    if (hasActivePaystackSub) {
      if (existing.paystackSubscriptionCode && existing.paystackEmailToken) {
        try {
          await this.billingPaystack.cancelSubscription(
            existing.paystackSubscriptionCode,
            existing.paystackEmailToken,
          );
        } catch (e: any) {
          this.logger.error(
            `[GoogleSubscriptionPayment] Failed to auto-cancel Paystack subscription for company ${companyId} during Google switch-over — needs manual cancellation: ${e?.message}`,
          );
        }
      }
      await this.subscriptions.cancel(
        companyId,
        'Switched to Google Play In-App Purchase',
      );
    }

    // ── Idempotency gate ────────────────────────────────────
    // Mirrors apple-subscription-payment.service.ts exactly: insert
    // first, race on the unique google_order_id index. Whichever caller
    // wins (client confirm vs. RTDN's SUBSCRIPTION_PURCHASED
    // notification, retries, double-taps) performs the side effects.
    const inserted = await this.db
      .insert(subscriptionInvoices)
      .values({
        companyId,
        type: 'subscription',
        status: 'paid',
        amountNGN: 0, // Google charges in the buyer's local currency,
        // not NGN — same reasoning as Apple's invoice row: exists for
        // idempotency and history, not NGN reconciliation.
        googleOrderId: orderId,
        paidAt: new Date(),
      })
      .onConflictDoNothing({
        target: subscriptionInvoices.googleOrderId,
      })
      .returning({ id: subscriptionInvoices.id })
      .execute();

    if (inserted.length === 0) {
      // Same gap as Apple's equivalent check: the invoice row only
      // proves this order was recorded once, not that activate() ever
      // completed. Re-check before bailing.
      const current = await this.subscriptions.getByCompany(companyId);
      const alreadyActivatedForThisOrder =
        current?.googleOrderId === orderId && current?.status === 'active';

      if (alreadyActivatedForThisOrder) {
        this.logger.warn(
          `[GoogleSubscriptionPayment] Already confirmed and activated, skipping: ${orderId}`,
        );
        // Still worth ensuring acknowledgement went through — a crash
        // between the first activate() and its acknowledge() call would
        // otherwise leave the purchase silently ticking toward
        // Google's 3-day auto-refund with nothing to retry it.
        await this.ensureAcknowledged(purchase);
        return;
      }

      this.logger.warn(
        `[GoogleSubscriptionPayment] Invoice existed but activation never completed for ${orderId} — retrying activation now`,
      );
    }

    await this.subscriptions.activate(
      companyId,
      plan.id,
      billingCycle,
      'google',
      {
        googlePurchaseToken: purchaseToken,
        googleOrderId: orderId,
      },
    );

    const creditsGranted = creditsForCycle(plan, billingCycle);
    if (creditsGranted > 0) {
      await this.credits.topUp(
        companyId,
        creditsGranted,
        'email',
        `Plan credits — ${plan.name}`,
      );
    }

    await this.ensureAcknowledged(purchase);

    this.logger.log(
      `[GoogleSubscriptionPayment] Activated ${plan.name} ${billingCycle} for company ${companyId} via Google (order ${orderId})`,
    );
  }

  /**
   * Google auto-refunds an unacknowledged purchase after 3 days — no
   * Apple equivalent. Called after activation succeeds rather than
   * before, so a Google-side acknowledgement failure never blocks a
   * merchant from getting the plan they already paid for; worst case
   * this silently no-ops on an already-acknowledged token (see
   * GoogleIapService.acknowledgePurchase).
   */
  private async ensureAcknowledged(purchase: {
    acknowledgementState: string;
    purchaseToken: string;
    basePlanId: string;
  }): Promise<void> {
    if (
      purchase.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED'
    ) {
      return;
    }
    await this.googleIap.acknowledgePurchase(
      purchase.purchaseToken,
      purchase.basePlanId,
    );
  }
}
