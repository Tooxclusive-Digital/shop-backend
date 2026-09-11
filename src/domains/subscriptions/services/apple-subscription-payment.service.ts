// src/domains/subscriptions/services/apple-subscription-payment.service.ts
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { subscriptionInvoices } from 'src/infrastructure/drizzle/schema';
import { AppleIapService } from './apple-iap.service';
import { CompanySubscriptionsService } from './company-subscriptions.service';
import { BillingPaystackService } from './billing-paystack.service';
import { CreditService } from 'src/domains/subscriptions/credits/credits.service';
import { creditsForCycle } from '../billing-cycle';

/**
 * Apple's purchase flow is the inverse of Paystack's: StoreKit already
 * charged the user client-side before this service ever runs. There is no
 * separate initiate/verify step — confirmPurchase() is the entire flow,
 * collapsed into one call. Kept as its own service rather than folded into
 * SubscriptionPaymentService since the two providers' idempotency keys,
 * verification mechanics, and conflict rules differ enough that sharing a
 * file would mean `if (provider === 'apple')` branches through otherwise-
 * clean Paystack code.
 */
@Injectable()
export class AppleSubscriptionPaymentService {
  private readonly logger = new Logger(AppleSubscriptionPaymentService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly appleIap: AppleIapService,
    private readonly subscriptions: CompanySubscriptionsService,
    private readonly billingPaystack: BillingPaystackService,
    private readonly credits: CreditService,
  ) {}

  async confirmPurchase(
    companyId: string,
    signedTransactionJWS: string,
  ): Promise<void> {
    // ── Verify the transaction is real and actually Apple's ───
    const transaction =
      await this.appleIap.verifyTransaction(signedTransactionJWS);

    const { productId, originalTransactionId, transactionId, purchaseDate } =
      transaction;

    if (!productId || !originalTransactionId || !transactionId) {
      throw new BadRequestException(
        'Verified transaction is missing required fields.',
      );
    }

    // ── Cross-rail conflict ──────────────────────────────────
    // By the time this runs, StoreKit has already charged the user —
    // there is no "reject and refund" option available to us, so an
    // existing active Paystack subscription can no longer be treated as
    // a hard block (it was, until this was caught in testing: blocking
    // here left a paying customer with nothing activated). Instead,
    // Apple wins — activate it below — and we best-effort cancel the
    // old Paystack subscription so it doesn't also keep billing.
    // An existing active APPLE subscription is not a conflict at all:
    // it just means this is a legitimate re-confirm (Restore Purchases,
    // or a retried confirm after a dropped network response), which
    // must succeed idempotently regardless.
    const existing = await this.subscriptions.getByCompany(companyId);
    const hasActivePaystackSub =
      existing &&
      existing.billingProvider === 'paystack' &&
      ['trialing', 'active'].includes(existing.status);

    // ── Same-rail plan switch (e.g. Pro -> Growth, both via Apple) ──
    // Within one App Store Connect subscription group, StoreKit itself
    // auto-cancels/replaces the old product entitlement the instant the
    // user buys a different product in the group — there is no server
    // API to "cancel" it ourselves, nor is one needed. The only gap is
    // visibility: without this, a merchant tapping the wrong tier while
    // already subscribed silently overwrites their plan with no trace
    // that it was a switch rather than a fresh purchase.
    const { plan, billingCycle } =
      await this.appleIap.mapProductIdToPlan(productId);

    const isAppleToAppleSwitch =
      existing &&
      existing.billingProvider === 'apple' &&
      existing.status === 'active' &&
      existing.planId !== plan.id;

    if (isAppleToAppleSwitch) {
      this.logger.log(
        `[AppleSubscriptionPayment] Plan switch via Apple for company ${companyId}: ${existing.planId} -> ${plan.id} (txn ${transactionId})`,
      );
    }

    if (hasActivePaystackSub) {
      // Only real Paystack recurring plans (monthly/annual) carry a
      // subscription code — quarterly/semiannual are periodic one-time
      // charges with nothing to cancel via Paystack's API, so local
      // status alone is sufficient there.
      if (existing.paystackSubscriptionCode && existing.paystackEmailToken) {
        try {
          await this.billingPaystack.cancelSubscription(
            existing.paystackSubscriptionCode,
            existing.paystackEmailToken,
          );
        } catch (e: any) {
          // Do not let a failed Paystack cancel block the Apple
          // activation the user already paid for — log for manual
          // follow-up (support needs to cancel it by hand) instead.
          this.logger.error(
            `[AppleSubscriptionPayment] Failed to auto-cancel Paystack subscription for company ${companyId} during Apple switch-over — needs manual cancellation: ${e?.message}`,
          );
        }
      }
      await this.subscriptions.cancel(
        companyId,
        'Switched to Apple In-App Purchase',
      );
    }

    // ── Idempotency gate ────────────────────────────────────
    // Mirrors subscription-payment.service.ts::confirm exactly: insert
    // first, race on the unique apple_transaction_id index. Whichever
    // caller wins (client confirm vs. the Phase 3 webhook's SUBSCRIBED
    // notification, retries, double-taps) performs the side effects.
    const inserted = await this.db
      .insert(subscriptionInvoices)
      .values({
        companyId,
        type: 'subscription',
        status: 'paid',
        amountNGN: 0, // Apple charges are in the buyer's local currency,
        // not NGN — this invoice row exists for idempotency and history,
        // not NGN reconciliation. See open decision on Apple invoice
        // amount reporting if that's needed later.
        appleTransactionId: transactionId,
        paidAt: purchaseDate ? new Date(purchaseDate) : new Date(),
      })
      .onConflictDoNothing({
        target: subscriptionInvoices.appleTransactionId,
      })
      .returning({ id: subscriptionInvoices.id })
      .execute();

    if (inserted.length === 0) {
      // The invoice row only proves Apple's charge was recorded once —
      // it does NOT prove activate() ever ran to completion (a crash,
      // deploy, or thrown error between the insert and activate() below
      // leaves exactly this state: "paid" forever, nothing ever
      // activated, and the unique index blocking every future retry of
      // this transaction). Re-check the subscription itself before
      // bailing — only skip if this transaction is genuinely already
      // reflected as the active subscription.
      const current = await this.subscriptions.getByCompany(companyId);
      const alreadyActivatedForThisTxn =
        current?.appleTransactionId === transactionId &&
        current?.status === 'active';

      if (alreadyActivatedForThisTxn) {
        this.logger.warn(
          `[AppleSubscriptionPayment] Already confirmed and activated, skipping: ${transactionId}`,
        );
        return;
      }

      this.logger.warn(
        `[AppleSubscriptionPayment] Invoice existed but activation never completed for ${transactionId} — retrying activation now`,
      );
    }

    await this.subscriptions.activate(
      companyId,
      plan.id,
      billingCycle,
      'apple',
      {
        appleOriginalTransactionId: originalTransactionId,
        appleTransactionId: transactionId,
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

    this.logger.log(
      `[AppleSubscriptionPayment] Activated ${plan.name} ${billingCycle} for company ${companyId} via Apple (txn ${transactionId})`,
    );
  }
}
