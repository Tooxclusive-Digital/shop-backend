// src/domains/subscriptions/services/google-subscription-payment.service.ts
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { subscriptionInvoices } from 'src/infrastructure/drizzle/schema';
import { GoogleIapService } from './google-iap.service';
import { CompanySubscriptionsService } from './company-subscriptions.service';
import { BillingPaystackService } from './billing-paystack.service';
import { CreditService } from 'src/domains/subscriptions/credits/credits.service';
import { creditsForCycle } from '../billing-cycle';

const ALREADY_LINKED_MESSAGE =
  'This Google Play subscription is already linked to another SalesCenta account.';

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

    // ── Ownership ────────────────────────────────────────────
    // A Play subscription follows the Google account, not the SalesCenta
    // login — restoring on a phone signed into a different company would
    // otherwise hand that company someone else's purchase. Checked before
    // any side effect.
    const owner =
      await this.subscriptions.getByGooglePurchaseToken(purchaseToken);
    if (owner && owner.companyId !== companyId) {
      throw new ConflictException(ALREADY_LINKED_MESSAGE);
    }

    // ── Cross-rail conflict ──────────────────────────────────
    // Play Billing has already charged the user by the time this runs, so
    // an existing active Paystack subscription is not a hard block —
    // Google wins, and the old Paystack sub is cancelled once activation
    // below has succeeded (never before: a failed activation would leave
    // the company with nothing). An existing active GOOGLE subscription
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
      // The order was recorded by an earlier call. If that was another
      // company whose activation never finished, the ownership check
      // above can't see it — the invoice row is the only trace.
      const [recorded] = await this.db
        .select({ companyId: subscriptionInvoices.companyId })
        .from(subscriptionInvoices)
        .where(eq(subscriptionInvoices.googleOrderId, orderId))
        .limit(1)
        .execute();
      if (recorded && recorded.companyId !== companyId) {
        throw new ConflictException(ALREADY_LINKED_MESSAGE);
      }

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
      { periodEnd: purchase.expiryTime },
    );

    if (hasActivePaystackSub) {
      await this.cancelSupersededPaystack(companyId, existing);
    }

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
   * Stops the old Paystack subscription billing after Google has taken
   * over. Takes the codes from the row as it was before activate(), which
   * clears them. Best-effort: a Paystack failure must not undo a plan the
   * user already paid Google for, so it's logged for manual follow-up.
   */
  private async cancelSupersededPaystack(
    companyId: string,
    previous: {
      paystackSubscriptionCode: string | null;
      paystackEmailToken: string | null;
    },
  ): Promise<void> {
    this.logger.log(
      `[GoogleSubscriptionPayment] Company ${companyId} switched from Paystack to Google Play`,
    );
    // Only a company on Paystack auto-renew has a subscription code; a
    // one-off card payment leaves nothing to stop on Paystack's side.
    if (!previous.paystackSubscriptionCode || !previous.paystackEmailToken) {
      return;
    }
    try {
      await this.billingPaystack.disableSubscription(
        previous.paystackSubscriptionCode,
        previous.paystackEmailToken,
      );
    } catch (e: any) {
      this.logger.error(
        `[GoogleSubscriptionPayment] Failed to auto-cancel Paystack subscription for company ${companyId} during Google switch-over — needs manual cancellation: ${e?.message}`,
      );
    }
  }

  /**
   * Google auto-refunds an unacknowledged purchase after 3 days — no
   * Apple equivalent. Called after activation succeeds rather than
   * before, so a Google-side acknowledgement failure never blocks a
   * merchant from getting the plan they already paid for; a failure is
   * logged, not thrown (see GoogleIapService.acknowledgePurchase).
   */
  private async ensureAcknowledged(purchase: {
    acknowledgementState: string;
    purchaseToken: string;
    productId: string;
  }): Promise<void> {
    if (
      purchase.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED'
    ) {
      return;
    }
    await this.googleIap.acknowledgePurchase(
      purchase.purchaseToken,
      purchase.productId,
    );
  }
}
