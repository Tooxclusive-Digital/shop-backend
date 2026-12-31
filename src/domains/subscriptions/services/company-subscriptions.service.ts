// src/domains/subscriptions/services/company-subscriptions.service.ts
import { Injectable, Inject, Logger, NotFoundException } from '@nestjs/common';
import { and, eq, isNotNull } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { companySubscriptions } from 'src/infrastructure/drizzle/schema';
import {
  BillingCycle,
  BillingProvider,
} from 'src/infrastructure/drizzle/schema/enum.schema';
import { SubscriptionPlansService } from './subscription-plans.service';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { ENTERPRISE_PLAN_NAME } from '../plan-tier';
import { addBillingCycle } from '../billing-cycle';

const SUB_CACHE_KEY = 'subscription:with-plan';
const SUB_TTL = 60 * 5; // 5 minutes

@Injectable()
export class CompanySubscriptionsService {
  private readonly logger = new Logger(CompanySubscriptionsService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly plans: SubscriptionPlansService,
    private readonly cache: CacheService,
  ) {}

  // ── Invalidate subscription cache ─────────────────────────
  private async bust(companyId: string): Promise<void> {
    await this.cache.bumpCompanyVersion(companyId);
  }

  // ── Start trial ───────────────────────────────────────────
  async startTrial(companyId: string): Promise<void> {
    const freePlan = await this.plans.getFreePlan();

    const trialEndsAt = new Date();
    trialEndsAt.setDate(trialEndsAt.getDate() + 14);

    const periodStart = new Date();
    const periodEnd = new Date();
    periodEnd.setDate(periodEnd.getDate() + 14);

    await this.db
      .insert(companySubscriptions)
      .values({
        companyId,
        planId: freePlan.id,
        status: 'trialing',
        billingCycle: 'monthly',
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        trialEndsAt,
      })
      .onConflictDoNothing()
      .execute();

    await this.bust(companyId);

    this.logger.log(
      `[Subscriptions] Trial started for company ${companyId} — ends ${trialEndsAt.toISOString()}`,
    );
  }

  // ── Get current subscription ──────────────────────────────
  async getByCompany(companyId: string) {
    const [sub] = await this.db
      .select()
      .from(companySubscriptions)
      .where(eq(companySubscriptions.companyId, companyId))
      .limit(1)
      .execute();

    return sub ?? null;
  }

  async getByCompanyOrThrow(companyId: string) {
    const sub = await this.getByCompany(companyId);
    if (!sub) throw new NotFoundException('No subscription found.');
    return sub;
  }

  // ── Lookup by Apple's durable subscription identifier ─────
  // App Store Server Notifications identify the subscriber only by
  // originalTransactionId, never by companyId — this is how the Apple
  // webhook maps a notification back to a row. Only resolves rows whose
  // initial purchase went through the Apple confirm flow (which is what
  // writes this column in the first place).
  async getByAppleOriginalTransactionId(originalTransactionId: string) {
    const [sub] = await this.db
      .select()
      .from(companySubscriptions)
      .where(
        eq(
          companySubscriptions.appleOriginalTransactionId,
          originalTransactionId,
        ),
      )
      .limit(1)
      .execute();

    return sub ?? null;
  }

  // Mirrors getByAppleOriginalTransactionId above — Google's Real-time
  // Developer Notifications key off purchaseToken the same way Apple's
  // App Store Server Notifications key off originalTransactionId.
  async getByGooglePurchaseToken(purchaseToken: string) {
    const [sub] = await this.db
      .select()
      .from(companySubscriptions)
      .where(eq(companySubscriptions.googlePurchaseToken, purchaseToken))
      .limit(1)
      .execute();

    return sub ?? null;
  }

  // Paystack's subscription and invoice webhooks name the subscription,
  // never the company; this is how they find the row.
  async getByPaystackSubscriptionCode(subscriptionCode: string) {
    const [sub] = await this.db
      .select()
      .from(companySubscriptions)
      .where(
        eq(companySubscriptions.paystackSubscriptionCode, subscriptionCode),
      )
      .limit(1)
      .execute();

    return sub ?? null;
  }

  // A renewal's charge.success names only the customer, so this finds the
  // auto-renewing row that customer pays for.
  async getAutoRenewingByPaystackCustomer(customerCode: string) {
    const [sub] = await this.db
      .select()
      .from(companySubscriptions)
      .where(
        and(
          eq(companySubscriptions.paystackCustomerCode, customerCode),
          isNotNull(companySubscriptions.paystackSubscriptionCode),
        ),
      )
      .limit(1)
      .execute();

    return sub ?? null;
  }

  // ── Get with plan — cached ────────────────────────────────
  async getWithPlan(companyId: string) {
    return this.cache.getOrSetVersioned(
      companyId,
      [SUB_CACHE_KEY],
      async () => {
        const sub = await this.getByCompany(companyId);
        if (!sub) return null;
        const plan = await this.plans.getById(sub.planId);
        return { ...sub, plan };
      },
      { ttlSeconds: SUB_TTL },
    );
  }

  // ── Activate subscription after payment ──────────────────
  async activate(
    companyId: string,
    planId: string,
    billingCycle: BillingCycle,
    provider: BillingProvider,
    providerRefs?: {
      paystackSubscriptionCode?: string;
      paystackCustomerCode?: string;
      paystackEmailToken?: string;
      paystackAuthorizationCode?: string;
      appleOriginalTransactionId?: string;
      appleTransactionId?: string;
      googlePurchaseToken?: string;
      googleOrderId?: string;
    },
    // Apple and Google say when what was paid for runs out, and charge
    // again then. Our own month arithmetic drifts from it, so theirs wins.
    options?: { periodEnd?: Date | null },
  ): Promise<void> {
    const now = new Date();

    // ── Get existing sub to check original period end ─────────
    const existing = await this.getByCompany(companyId);
    const existingEnd = existing?.currentPeriodEnd
      ? new Date(existing.currentPeriodEnd)
      : null;
    const isSamePlanAndCycle =
      existing?.planId === planId && existing?.billingCycle === billingCycle;

    // ── Calculate next period end ──────────────────────────────
    // - Past due (existingEnd < now): next billing is still from the
    //   original due date, e.g. due June 1, paid June 19 → next due July 1.
    // - Re-purchasing the SAME plan+cycle while still active (existingEnd
    //   >= now): extend from that end date instead of stamping from today
    //   — otherwise a company that pays again mid-cycle loses whatever
    //   time was already paid for. Previously this branch didn't exist:
    //   any future existingEnd fell through to "now", silently discarding
    //   remaining days on every re-purchase.
    // - Switching plan or cycle while still active, or a genuinely new
    //   subscription: stamp from today. No proration support today, so
    //   carrying over leftover time from a DIFFERENT plan/cycle would be
    //   more surprising than losing it — this matches the prior behavior
    //   for switches, only the same-plan-and-cycle case changes.
    const baseDate =
      existingEnd && (existingEnd < now || isSamePlanAndCycle)
        ? existingEnd
        : now;
    const periodEnd =
      options?.periodEnd ?? addBillingCycle(baseDate, billingCycle);

    await this.db
      .update(companySubscriptions)
      .set({
        planId,
        status: 'active',
        billingCycle,
        billingProvider: provider,
        currentPeriodStart: now, // ← when they actually paid
        currentPeriodEnd: periodEnd, // ← next due from original date
        trialEndsAt: null,
        paystackSubscriptionCode:
          providerRefs?.paystackSubscriptionCode ?? null,
        paystackCustomerCode: providerRefs?.paystackCustomerCode ?? null,
        paystackEmailToken: providerRefs?.paystackEmailToken ?? null,
        paystackAuthorizationCode:
          providerRefs?.paystackAuthorizationCode ?? null,
        appleOriginalTransactionId:
          providerRefs?.appleOriginalTransactionId ?? null,
        appleTransactionId: providerRefs?.appleTransactionId ?? null,
        googlePurchaseToken: providerRefs?.googlePurchaseToken ?? null,
        googleOrderId: providerRefs?.googleOrderId ?? null,
        updatedAt: now,
      })
      .where(eq(companySubscriptions.companyId, companyId))
      .execute();

    await this.bust(companyId);

    this.logger.log(
      `[Subscriptions] Activated plan ${planId} for company ${companyId} — next due ${periodEnd.toISOString()}`,
    );
  }

  // ── Renew subscription ────────────────────────────────────
  // `periodEnd` is when whoever charges the card next does so: Paystack's
  // next_payment_date, or the expiry Apple or Google gives. Our own month
  // arithmetic drifts from it (Paystack caps the billing day at the 28th;
  // a lapsed App Store plan restarts on the day it's paid for again).
  async renew(
    companyId: string,
    options?: { periodEnd?: Date | null },
  ): Promise<void> {
    const sub = await this.getByCompanyOrThrow(companyId);
    const now = new Date();

    // ── Base from the existing period end, whether past due or still
    // active — a renewal is always the same plan+cycle, so extending
    // from the current end date is always correct here (unlike activate,
    // which may be a plan/cycle switch).
    const baseDate = sub.currentPeriodEnd
      ? new Date(sub.currentPeriodEnd)
      : now;

    const periodEnd =
      options?.periodEnd ?? addBillingCycle(baseDate, sub.billingCycle);

    await this.db
      .update(companySubscriptions)
      .set({
        status: 'active',
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
        updatedAt: now,
      })
      .where(eq(companySubscriptions.companyId, companyId))
      .execute();

    await this.bust(companyId);

    this.logger.log(
      `[Subscriptions] Renewed for company ${companyId} — next due ${periodEnd.toISOString()}`,
    );
  }

  // ── Paystack auto-renewal references ──────────────────────
  // Auto-renew is on exactly when a Paystack row has a subscription code.
  async setPaystackSubscription(
    companyId: string,
    refs: {
      subscriptionCode: string;
      emailToken: string;
      authorizationCode: string | null;
    },
  ): Promise<void> {
    await this.db
      .update(companySubscriptions)
      .set({
        paystackSubscriptionCode: refs.subscriptionCode,
        paystackEmailToken: refs.emailToken,
        paystackAuthorizationCode: refs.authorizationCode,
        updatedAt: new Date(),
      })
      .where(eq(companySubscriptions.companyId, companyId))
      .execute();

    await this.bust(companyId);
  }

  // Clears only the named subscription, so a late event for an old one
  // can't switch off the subscription that replaced it. The card is kept
  // so auto-renew can be turned back on.
  async clearPaystackSubscription(
    companyId: string,
    subscriptionCode: string,
  ): Promise<void> {
    await this.db
      .update(companySubscriptions)
      .set({
        paystackSubscriptionCode: null,
        paystackEmailToken: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(companySubscriptions.companyId, companyId),
          eq(companySubscriptions.paystackSubscriptionCode, subscriptionCode),
        ),
      )
      .execute();

    await this.bust(companyId);
  }

  // ── Mark past due ─────────────────────────────────────────
  async markPastDue(companyId: string): Promise<void> {
    await this.db
      .update(companySubscriptions)
      .set({ status: 'past_due', updatedAt: new Date() })
      .where(eq(companySubscriptions.companyId, companyId))
      .execute();

    await this.bust(companyId);
  }

  // ── Mark expired ──────────────────────────────────────────
  async markExpired(companyId: string): Promise<void> {
    await this.db
      .update(companySubscriptions)
      .set({ status: 'expired', updatedAt: new Date() })
      .where(eq(companySubscriptions.companyId, companyId))
      .execute();

    await this.bust(companyId);
  }

  // ── Cancel ────────────────────────────────────────────────
  async cancel(companyId: string, reason?: string): Promise<void> {
    await this.db
      .update(companySubscriptions)
      .set({
        status: 'cancelled',
        cancelledAt: new Date(),
        cancelReason: reason ?? null,
        updatedAt: new Date(),
      })
      .where(eq(companySubscriptions.companyId, companyId))
      .execute();

    await this.bust(companyId);

    this.logger.log(
      `[Subscriptions] Cancelled subscription for company ${companyId}`,
    );
  }

  // ── Assign custom plan (Godfather/enterprise) ─────────────
  async assignCustomPlan(companyId: string): Promise<void> {
    const customPlan = await this.plans.getByName(ENTERPRISE_PLAN_NAME);
    if (!customPlan) throw new NotFoundException('Enterprise plan not found.');

    const now = new Date();
    const periodEnd = new Date();
    periodEnd.setFullYear(periodEnd.getFullYear() + 100);

    const existing = await this.getByCompany(companyId);

    if (existing) {
      await this.db
        .update(companySubscriptions)
        .set({
          planId: customPlan.id,
          status: 'active',
          billingCycle: 'monthly',
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
          trialEndsAt: null,
          updatedAt: now,
        })
        .where(eq(companySubscriptions.companyId, companyId))
        .execute();
    } else {
      await this.db
        .insert(companySubscriptions)
        .values({
          companyId,
          planId: customPlan.id,
          status: 'active',
          billingCycle: 'monthly',
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
        })
        .execute();
    }

    await this.bust(companyId);

    this.logger.log(
      `[Subscriptions] Enterprise plan assigned to company ${companyId}`,
    );
  }

  // ── Check if active ───────────────────────────────────────
  async isActive(companyId: string): Promise<boolean> {
    const sub = await this.getByCompany(companyId);
    if (!sub) return false;
    return ['trialing', 'active'].includes(sub.status);
  }
}
