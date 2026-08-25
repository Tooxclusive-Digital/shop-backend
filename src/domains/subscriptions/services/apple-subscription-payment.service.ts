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
import { CreditService } from 'src/domains/credits/credits.service';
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

    // ── Conflict guard ──────────────────────────────────────
    // Only block on an active PAYSTACK subscription — an existing active
    // APPLE subscription just means this is a legitimate re-confirm
    // (Restore Purchases, or a retried confirm after a dropped network
    // response) and must succeed idempotently, not be rejected.
    const existing = await this.subscriptions.getByCompany(companyId);
    const hasActivePaystackSub =
      existing &&
      existing.billingProvider === 'paystack' &&
      ['trialing', 'active'].includes(existing.status);

    if (hasActivePaystackSub) {
      throw new BadRequestException(
        'You already have an active plan — manage it from the web dashboard.',
      );
    }

    // ── Resolve which plan/cycle this product maps to ──────────
    const { plan, billingCycle } =
      await this.appleIap.mapProductIdToPlan(productId);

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
      this.logger.warn(
        `[AppleSubscriptionPayment] Already confirmed, skipping: ${transactionId}`,
      );
      return;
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
