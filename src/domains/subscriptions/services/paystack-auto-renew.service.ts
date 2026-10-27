// src/domains/subscriptions/services/paystack-auto-renew.service.ts
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, eq, inArray, isNotNull, lte, ne, or } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companySubscriptions,
  subscriptionInvoices,
} from 'src/infrastructure/drizzle/schema';
import type { CompanySubscription } from 'src/infrastructure/drizzle/schema/subscriptions/company-subscriptions.schema';
import {
  BillingPaystackService,
  PAYSTACK_INTERVAL,
  PaystackBillingError,
} from './billing-paystack.service';
import { CompanySubscriptionsService } from './company-subscriptions.service';
import { SubscriptionPlansService } from './subscription-plans.service';
import { CreditService } from 'src/domains/subscriptions/credits/credits.service';
import { isEnterprisePlan } from '../plan-tier';
import { BillingRecipientsService } from './billing-recipients.service';
import { SubscriptionNotificationService } from 'src/domains/notification/email/services/subscription-notification.service';
import { creditsForCycle, priceForCycle } from '../billing-cycle';

const DAY_MS = 24 * 60 * 60 * 1000;

/** The card a Paystack charge was paid with, as `authorization` on the
 *  charge. Only a reusable card can be charged again. */
export type PaystackCard = {
  authorization_code?: string;
  reusable?: boolean;
  channel?: string;
} | null;

type PaystackRefs = {
  paystackSubscriptionCode: string | null;
  paystackEmailToken: string | null;
  paystackAuthorizationCode?: string | null;
};

/** A renewal charge, as verified with Paystack. */
type RenewalCharge = {
  reference: string;
  amountKobo: number;
  currency: string | null;
  planCode: string | null;
  paidAt: Date;
};

function metadataOf(raw: unknown): Record<string, any> {
  let metadata: unknown = raw;
  if (typeof metadata === 'string') {
    try {
      metadata = JSON.parse(metadata);
    } catch {
      return {};
    }
  }
  return metadata && typeof metadata === 'object' && !Array.isArray(metadata)
    ? (metadata as Record<string, any>)
    : {};
}

/** Paystack marks the charges its subscriptions make with
 *  `invoice_action`: "create" for a renewal, "update" for a late payment of
 *  a failed one. Our own checkouts carry our metadata instead. */
export function isSubscriptionCharge(metadata: unknown): boolean {
  const action = metadataOf(metadata).invoice_action;
  return action === 'create' || action === 'update';
}

/**
 * Paystack auto-renewal for plans paid by card. Paystack does the recurring
 * charge (its Subscriptions API); this service decides when a company gets
 * a Paystack subscription, makes sure none outlives the company's plan, and
 * is the only code that records a renewal.
 *
 * Plan and test results: docs/paystack-auto-renew/plan.md and findings.md.
 *
 * Auto-renew is on exactly when a Paystack row has a subscription code.
 * Only creating a subscription is behind the kill switch; turning
 * subscriptions off and recording renewals always run, and do nothing while
 * no subscription exists.
 */
@Injectable()
export class PaystackAutoRenewService {
  private readonly logger = new Logger(PaystackAutoRenewService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly paystack: BillingPaystackService,
    private readonly subscriptions: CompanySubscriptionsService,
    private readonly plans: SubscriptionPlansService,
    private readonly credits: CreditService,
    private readonly config: ConfigService,
    private readonly recipients: BillingRecipientsService,
    private readonly notifications: SubscriptionNotificationService,
  ) {}

  // ── Kill switch ───────────────────────────────────────────
  // PAYSTACK_AUTO_RENEW_ENABLED=true for everyone, or
  // PAYSTACK_AUTO_RENEW_COMPANY_IDS=<id>,<id> for named companies only.
  isEnabledFor(companyId: string): boolean {
    if (this.config.get<string>('PAYSTACK_AUTO_RENEW_ENABLED') === 'true') {
      return true;
    }
    const ids = (
      this.config.get<string>('PAYSTACK_AUTO_RENEW_COMPANY_IDS') ?? ''
    )
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean);
    return ids.includes(companyId);
  }

  // ── After a card checkout ─────────────────────────────────
  /**
   * Called by SubscriptionPaymentService.confirm() once a checkout payment
   * has activated the plan. Never throws: the payment has already gone
   * through, and a problem here only means no auto-renewal.
   *
   * Every checkout payment replaces any existing Paystack subscription (a
   * plan or cycle change, a manual renewal, paying off a failed renewal).
   * The old one is turned off first: Paystack allows one active
   * subscription per customer per plan, so creating the new one first
   * fails on the same plan.
   *
   * `previous` are the row's references from before activate(), which
   * clears them.
   */
  async afterCheckoutPayment(
    companyId: string,
    previous: PaystackRefs | null,
    input: { card: PaystackCard; customerCode?: string; consent: boolean },
  ): Promise<void> {
    try {
      if (previous?.paystackSubscriptionCode && previous.paystackEmailToken) {
        const stopped = await this.disableRefs(
          companyId,
          previous.paystackSubscriptionCode,
          previous.paystackEmailToken,
          'replaced by a new payment',
        );
        if (!stopped) {
          // Keep tracking the old one, rather than start a second
          // subscription beside a live one.
          await this.subscriptions.setPaystackSubscription(companyId, {
            subscriptionCode: previous.paystackSubscriptionCode,
            emailToken: previous.paystackEmailToken,
            authorizationCode: previous.paystackAuthorizationCode ?? null,
          });
          return;
        }
      }

      await this.setUp(companyId, input);
    } catch (err: any) {
      this.logger.error(
        `[PaystackAutoRenew][ALERT] ${companyId}: auto-renew setup failed after a successful payment: ${err?.message}`,
      );
    }
  }

  // Creates the subscription only if every condition holds; otherwise logs
  // why and leaves auto-renew off.
  private async setUp(
    companyId: string,
    input: { card: PaystackCard; customerCode?: string; consent: boolean },
  ): Promise<void> {
    const skip = (why: string, alert = false) => {
      const tag = alert ? '[PaystackAutoRenew][ALERT]' : '[PaystackAutoRenew]';
      this.logger[alert ? 'error' : 'log'](
        `${tag} ${companyId}: no auto-renew, ${why}`,
      );
    };

    if (!input.consent) return skip('not chosen at checkout');
    if (!this.isEnabledFor(companyId)) return skip('switched off');

    const row = await this.subscriptions.getByCompany(companyId);
    if (!row || row.billingProvider !== 'paystack') {
      return skip('not billed by Paystack');
    }
    const plan = await this.plans.getById(row.planId);
    if (isEnterprisePlan(plan.name) || plan.name === 'Free') {
      return skip(`${plan.name} isn't self-serve`);
    }

    const card = input.card;
    if (!card?.authorization_code || card.reusable !== true) {
      return skip("the card can't be charged again");
    }
    if (card.channel && card.channel !== 'card') {
      return skip(`paid by ${card.channel}, not card`);
    }
    if (!input.customerCode) return skip('no Paystack customer');

    const planCode = this.plans.paystackPlanCodeFor(plan, row.billingCycle);
    if (!planCode) {
      return skip(
        `no Paystack plan for ${plan.name} ${row.billingCycle}`,
        true,
      );
    }

    const periodEnd = row.currentPeriodEnd
      ? new Date(row.currentPeriodEnd)
      : null;
    if (!periodEnd || periodEnd.getTime() <= Date.now()) {
      return skip('the period has already ended');
    }

    // Paystack plan prices are created by the sync script from our table;
    // if they've drifted, charging would bill the wrong amount.
    const mismatch = await this.planMismatch(planCode, plan, row.billingCycle);
    if (mismatch) return skip(mismatch, true);

    let created;
    try {
      created = await this.paystack.createSubscription({
        customerCode: input.customerCode,
        planCode,
        authorizationCode: card.authorization_code,
        startDate: periodEnd,
      });
    } catch (err: any) {
      return skip(
        `Paystack refused the subscription (${err instanceof PaystackBillingError ? err.paystackCode : 'error'}): ${err?.message}`,
        true,
      );
    }

    if (!created.subscriptionCode || !created.emailToken) {
      return skip('Paystack returned no subscription code or token', true);
    }

    await this.subscriptions.setPaystackSubscription(companyId, {
      subscriptionCode: created.subscriptionCode,
      emailToken: created.emailToken,
      authorizationCode: card.authorization_code,
    });

    const drift = created.nextPaymentDate
      ? Math.abs(created.nextPaymentDate.getTime() - periodEnd.getTime())
      : Infinity;
    if (drift > DAY_MS) {
      this.logger.error(
        `[PaystackAutoRenew][ALERT] ${companyId}: ${created.subscriptionCode} first charges ${created.nextPaymentDate?.toISOString() ?? 'never'}, period ends ${periodEnd.toISOString()}`,
      );
    }

    this.logger.log(
      `[PaystackAutoRenew] ${companyId}: auto-renew on, ${created.subscriptionCode} (${plan.name} ${row.billingCycle}) first charges ${created.nextPaymentDate?.toISOString()}`,
    );
  }

  // Null when the Paystack plan matches what we'd charge, else what's wrong.
  private async planMismatch(
    planCode: string,
    plan: Parameters<typeof priceForCycle>[0],
    cycle: CompanySubscription['billingCycle'],
  ): Promise<string | null> {
    const paystackPlan = await this.paystack.fetchPlan(planCode);
    const expectedKobo = priceForCycle(plan, cycle) * 100;
    if (paystackPlan.amountKobo !== expectedKobo) {
      return `Paystack plan ${planCode} charges ${paystackPlan.amountKobo} kobo, the plan costs ${expectedKobo}`;
    }
    if (paystackPlan.currency !== 'NGN') {
      return `Paystack plan ${planCode} is in ${paystackPlan.currency}`;
    }
    if (paystackPlan.interval !== PAYSTACK_INTERVAL[cycle]) {
      return `Paystack plan ${planCode} renews ${paystackPlan.interval}, the plan is ${cycle}`;
    }
    return null;
  }

  // ── Turning it off ────────────────────────────────────────
  /**
   * Stops Paystack charging this company and clears auto-renew. For every
   * way a company stops paying us by card: cancelling, expiring, deleting
   * the account, moving to the App Store or Google Play.
   *
   * Returns false if Paystack couldn't be stopped. The code is then kept, so
   * the daily sweep tries again, and it's an ALERT: it means a real charge
   * is still coming.
   */
  async disableForCompany(companyId: string, reason: string): Promise<boolean> {
    const row = await this.subscriptions.getByCompany(companyId);
    if (!row?.paystackSubscriptionCode || !row.paystackEmailToken) return true;
    return this.disableRefs(
      companyId,
      row.paystackSubscriptionCode,
      row.paystackEmailToken,
      reason,
    );
  }

  private async disableRefs(
    companyId: string,
    subscriptionCode: string,
    emailToken: string,
    reason: string,
  ): Promise<boolean> {
    try {
      await this.paystack.disableSubscription(subscriptionCode, emailToken);
    } catch (err: any) {
      this.logger.error(
        `[PaystackAutoRenew][ALERT] ${companyId}: couldn't stop ${subscriptionCode} (${reason}); Paystack may still charge: ${err?.message}`,
      );
      return false;
    }
    await this.subscriptions.clearPaystackSubscription(
      companyId,
      subscriptionCode,
    );
    this.logger.log(
      `[PaystackAutoRenew] ${companyId}: ${subscriptionCode} stopped (${reason})`,
    );
    return true;
  }

  // ── The billing page ──────────────────────────────────────
  async turnOff(companyId: string): Promise<void> {
    const stopped = await this.disableForCompany(companyId, 'turned off');
    if (!stopped) {
      throw new BadRequestException(
        "We couldn't turn off auto-renew just now. Please try again in a few minutes.",
      );
    }
  }

  /** Turns auto-renew back on with the card already on file, from the end
   *  of the current period. Nothing is charged now. */
  async turnOn(companyId: string): Promise<void> {
    const row = await this.subscriptions.getByCompanyOrThrow(companyId);
    if (row.paystackSubscriptionCode) return;
    if (!this.isEnabledFor(companyId)) {
      throw new BadRequestException("Auto-renew isn't available yet.");
    }
    if (row.billingProvider !== 'paystack' || row.status !== 'active') {
      throw new BadRequestException(
        'Auto-renew can only be turned on for an active plan paid by card.',
      );
    }
    if (!row.paystackAuthorizationCode || !row.paystackCustomerCode) {
      throw new BadRequestException(
        'Pay for your plan by card once to turn on auto-renew.',
      );
    }

    await this.setUp(companyId, {
      card: {
        authorization_code: row.paystackAuthorizationCode,
        reusable: true,
        channel: 'card',
      },
      customerCode: row.paystackCustomerCode,
      consent: true,
    });

    const after = await this.subscriptions.getByCompany(companyId);
    if (!after?.paystackSubscriptionCode) {
      throw new BadRequestException(
        "We couldn't turn on auto-renew just now. Please try again later.",
      );
    }
  }

  /** What the billing page shows: whether it can be used, whether it's on,
   *  and if so, the card and the next charge (read live from Paystack). */
  async status(companyId: string) {
    const row = await this.subscriptions.getByCompany(companyId);
    const available = this.isEnabledFor(companyId);
    if (!row?.paystackSubscriptionCode) {
      return { available, on: false as const };
    }
    const live = await this.paystack.fetchSubscription(
      row.paystackSubscriptionCode,
    );
    return {
      available,
      on: true as const,
      paystackStatus: live.status,
      nextChargeAt: live.nextPaymentDate,
      amountNGN: live.amountKobo != null ? live.amountKobo / 100 : null,
      card: live.card,
    };
  }

  /** Paystack's page for replacing the card. It expires after 24 hours, so
   *  it's fetched when the merchant clicks, never put in an email. */
  async manageLink(companyId: string): Promise<string> {
    const row = await this.subscriptions.getByCompanyOrThrow(companyId);
    if (!row.paystackSubscriptionCode) {
      throw new BadRequestException('Auto-renew is off.');
    }
    return this.paystack.generateManageLink(row.paystackSubscriptionCode);
  }

  // ── Recording renewals ────────────────────────────────────
  /**
   * The only code that records a renewal, from a webhook or the daily
   * sweep. Idempotent on the Paystack reference (the unique index on
   * subscription_invoices), so the same charge seen twice renews once.
   */
  async recordRenewal(
    row: CompanySubscription,
    charge: RenewalCharge,
  ): Promise<'recorded' | 'duplicate' | 'stray'> {
    const mapped = charge.planCode
      ? await this.plans.getByPaystackPlanCode(charge.planCode)
      : null;
    if (
      !mapped ||
      mapped.plan.id !== row.planId ||
      mapped.billingCycle !== row.billingCycle ||
      (charge.currency && charge.currency !== 'NGN')
    ) {
      this.logger.error(
        `[PaystackAutoRenew][ALERT] ${row.companyId}: charge ${charge.reference} (plan ${charge.planCode}, ${charge.currency}) doesn't match the company's ${row.billingCycle} plan; not renewed, refund by hand`,
      );
      return 'stray';
    }

    const inserted = await this.db
      .insert(subscriptionInvoices)
      .values({
        companyId: row.companyId,
        subscriptionId: row.id,
        type: 'subscription',
        status: 'paid',
        amountNGN: Math.round(charge.amountKobo / 100),
        paystackReference: charge.reference,
        paidAt: charge.paidAt,
      })
      .onConflictDoNothing({ target: subscriptionInvoices.paystackReference })
      .returning({ id: subscriptionInvoices.id })
      .execute();
    if (inserted.length === 0) return 'duplicate';

    // The new period ends when Paystack next charges.
    let periodEnd: Date | undefined;
    if (row.paystackSubscriptionCode) {
      const live = await this.paystack.fetchSubscription(
        row.paystackSubscriptionCode,
      );
      periodEnd = live.nextPaymentDate ?? undefined;
    }
    if (!periodEnd) {
      this.logger.error(
        `[PaystackAutoRenew][ALERT] ${row.companyId}: no next payment date for ${row.paystackSubscriptionCode}; renewed by our own dates`,
      );
    }
    await this.subscriptions.renew(row.companyId, { periodEnd });

    const creditsGranted = creditsForCycle(mapped.plan, row.billingCycle);
    if (creditsGranted > 0) {
      await this.credits.topUp(
        row.companyId,
        creditsGranted,
        'email',
        `Plan credits — ${mapped.plan.name}`,
      );
    }

    const expectedKobo = priceForCycle(mapped.plan, row.billingCycle) * 100;
    if (charge.amountKobo !== expectedKobo) {
      this.logger.error(
        `[PaystackAutoRenew][ALERT] ${row.companyId}: renewal ${charge.reference} charged ${charge.amountKobo} kobo, the plan costs ${expectedKobo}; recorded as charged`,
      );
    }

    this.logger.log(
      `[PaystackAutoRenew] ${row.companyId}: renewed by ${charge.reference}, next period ends ${periodEnd?.toISOString() ?? 'by our dates'}`,
    );
    return 'recorded';
  }

  // Looks a charge up with Paystack: the webhook's signature is trusted,
  // its contents are checked again, like every other charge on the account.
  private async verifiedCharge(
    reference: string,
  ): Promise<RenewalCharge | null> {
    const result = await this.paystack.verifyTransaction(reference);
    if (!result.verified) return null;
    const raw = result.raw ?? {};
    const planCode =
      typeof raw.plan === 'string'
        ? raw.plan
        : (raw.plan?.plan_code ?? raw.plan_object?.plan_code ?? null);
    return {
      reference: result.reference,
      amountKobo: typeof raw.amount === 'number' ? raw.amount : 0,
      currency: result.currency,
      planCode,
      paidAt: result.paidAt ? new Date(result.paidAt) : new Date(),
    };
  }

  /**
   * The daily sweep, so a missed webhook never leaves a paid renewal
   * unrecorded. Runs before the day-3 past-due flip, for rows that renew by
   * card and are due within a day.
   */
  async reconcileDue(now = new Date()): Promise<void> {
    const rows = await this.db
      .select()
      .from(companySubscriptions)
      .where(
        and(
          eq(companySubscriptions.billingProvider, 'paystack'),
          isNotNull(companySubscriptions.paystackSubscriptionCode),
          inArray(companySubscriptions.status, ['active', 'past_due']),
          lte(
            companySubscriptions.currentPeriodEnd,
            new Date(now.getTime() + DAY_MS),
          ),
        ),
      )
      .execute();

    for (const row of rows) {
      try {
        await this.reconcileRow(row);
      } catch (err: any) {
        this.logger.error(
          `[PaystackAutoRenew][ALERT] ${row.companyId}: reconcile failed: ${err?.message}`,
        );
      }
    }
  }

  // Paystack's transaction list shows renewal charges with an empty plan,
  // so they're picked out by invoice_action and verified one by one.
  private async reconcileRow(row: CompanySubscription): Promise<void> {
    if (!row.paystackCustomerCode || !row.currentPeriodEnd) return;
    const from = new Date(
      new Date(row.currentPeriodEnd).getTime() - 2 * DAY_MS,
    );
    const transactions = await this.paystack.listTransactions({
      customerCode: row.paystackCustomerCode,
      status: 'success',
      from,
    });

    for (const t of transactions) {
      if (
        !isSubscriptionCharge(t?.metadata) ||
        typeof t?.reference !== 'string'
      ) {
        continue;
      }
      const charge = await this.verifiedCharge(t.reference);
      if (!charge) continue;
      const outcome = await this.recordRenewal(row, charge);
      if (outcome === 'recorded') {
        this.logger.warn(
          `[PaystackAutoRenew] ${row.companyId}: renewal ${t.reference} recorded by the sweep, not a webhook`,
        );
        return;
      }
    }
  }

  /** Rows Paystack may still charge though we've stopped billing them:
   *  cancelled, expired, or moved to a store. Retried daily. */
  async stopCutOffSubscriptions(): Promise<void> {
    const rows = await this.db
      .select({ companyId: companySubscriptions.companyId })
      .from(companySubscriptions)
      .where(
        and(
          isNotNull(companySubscriptions.paystackSubscriptionCode),
          or(
            inArray(companySubscriptions.status, ['cancelled', 'expired']),
            ne(companySubscriptions.billingProvider, 'paystack'),
          ),
        ),
      )
      .execute();

    for (const { companyId } of rows) {
      await this.disableForCompany(companyId, 'no longer billed by card');
    }
  }

  // ── Webhook events ────────────────────────────────────────
  // Paystack's subscription events carry no metadata; they're matched by
  // subscription code (or, for a renewal charge, by customer).

  /** invoice.create (a renewal) or invoice.update (a late payment), once
   *  paid. */
  async onInvoicePaid(data: any): Promise<void> {
    const code = data?.subscription?.subscription_code;
    const reference = data?.transaction?.reference;
    if (!code || !reference) return;
    const row = await this.rowFor(code, 'invoice paid');
    if (!row) return;
    const charge = await this.verifiedCharge(reference);
    if (charge) await this.recordRenewal(row, charge);
  }

  /** charge.success made by a subscription (metadata.invoice_action). It
   *  names only the customer and plan, so it finds the row by customer. */
  async onSubscriptionCharge(data: any): Promise<void> {
    const customerCode = data?.customer?.customer_code;
    const reference = data?.reference;
    if (!customerCode || !reference) return;
    const row =
      await this.subscriptions.getAutoRenewingByPaystackCustomer(customerCode);
    if (!row) {
      this.logger.error(
        `[PaystackAutoRenew][ALERT] subscription charge ${reference} from ${customerCode}, who has no auto-renewing plan; refund by hand`,
      );
      return;
    }
    const charge = await this.verifiedCharge(reference);
    if (charge) await this.recordRenewal(row, charge);
  }

  /** invoice.payment_failed: Paystack retries the same invoice at its next
   *  attempt, but on a monthly plan that may be a month away, so the
   *  merchant goes past due and pays by hand (which replaces the
   *  subscription). */
  async onPaymentFailed(data: any): Promise<void> {
    const code = data?.subscription?.subscription_code;
    if (!code) return;
    const row = await this.rowFor(code, 'payment failed');
    if (!row) return;
    if (row.status === 'active') {
      await this.subscriptions.markPastDue(row.companyId);
      this.logger.warn(
        `[PaystackAutoRenew] ${row.companyId}: renewal charge failed (${data?.invoice_code ?? 'no invoice'}); past due`,
      );
      await this.sendCardDeclined(row);
    }
  }

  // Once, when the renewal first fails. The past-due reminders on days
  // 3 to 9 follow as for any other unpaid plan; expiry is day 9.
  private async sendCardDeclined(row: CompanySubscription): Promise<void> {
    try {
      const plan = await this.plans.getById(row.planId);
      for (const r of await this.recipients.forCompany(row.companyId)) {
        await this.notifications.sendPastDue({
          email: r.email,
          ownerName: `${r.firstName} ${r.lastName}`.trim(),
          companyName: r.companyName,
          planName: plan.name,
          daysUntilExpiry: 9,
          cardDeclined: true,
        });
      }
    } catch (err: any) {
      this.logger.error(
        `[PaystackAutoRenew] ${row.companyId}: card-declined email failed: ${err?.message}`,
      );
    }
  }

  /** subscription.not_renew: turned off, here or on Paystack's own page.
   *  `status: active` in it means the disable didn't take. */
  async onNotRenew(data: any): Promise<void> {
    const code = data?.subscription_code;
    if (!code) return;
    const row = await this.subscriptions.getByPaystackSubscriptionCode(code);
    if (data?.status === 'active') {
      this.logger.error(
        `[PaystackAutoRenew][ALERT] ${row?.companyId ?? 'unknown company'}: ${code} reported not renewing but still active; Paystack will charge it`,
      );
      return;
    }
    if (row) {
      await this.subscriptions.clearPaystackSubscription(row.companyId, code);
      this.logger.log(
        `[PaystackAutoRenew] ${row.companyId}: ${code} won't renew; auto-renew off`,
      );
    }
  }

  /** subscription.disable: the subscription has ended (status cancelled or
   *  complete). */
  async onDisabled(data: any): Promise<void> {
    const code = data?.subscription_code;
    if (!code) return;
    const row = await this.subscriptions.getByPaystackSubscriptionCode(code);
    if (row) {
      await this.subscriptions.clearPaystackSubscription(row.companyId, code);
    }
  }

  /** subscription.create: we create every subscription ourselves, so an
   *  unknown one was made outside SalesCenta. */
  async onCreated(data: any): Promise<void> {
    const code = data?.subscription_code;
    if (!code) return;
    if (await this.subscriptions.getByPaystackSubscriptionCode(code)) return;
    this.logger.warn(
      `[PaystackAutoRenew] ${code} created on Paystack isn't on any company (yet, if ours is still being saved)`,
    );
  }

  private async rowFor(code: string, what: string) {
    const row = await this.subscriptions.getByPaystackSubscriptionCode(code);
    if (!row) {
      this.logger.error(
        `[PaystackAutoRenew][ALERT] ${what} for ${code}, which isn't on any company`,
      );
    }
    return row;
  }
}
