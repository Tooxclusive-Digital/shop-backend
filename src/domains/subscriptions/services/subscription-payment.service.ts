// src/domains/subscriptions/services/subscription-payment.service.ts
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  subscriptionPlans,
  subscriptionInvoices,
} from 'src/infrastructure/drizzle/schema';
import {
  BillingCycle,
  BillingProvider,
  billingCycleEnum,
  SubscriptionStatus,
} from 'src/infrastructure/drizzle/schema/enum.schema';
import { BillingPaystackService } from './billing-paystack.service';
import { isEnterprisePlan } from '../plan-tier';
import { CompanySubscriptionsService } from './company-subscriptions.service';
import { SubscriptionPlansService } from './subscription-plans.service';
import { CreditService } from 'src/domains/subscriptions/credits/credits.service';
import { priceForCycle, creditsForCycle } from '../billing-cycle';
import { nanoid } from 'nanoid';
import {
  PaystackAutoRenewService,
  type PaystackCard,
} from './paystack-auto-renew.service';

/** What a verified Paystack charge says about where the money went. */
export type BillingCharge = {
  subaccountCode: string | null;
  currency: string | null;
};

export function billingChargeFrom(data: any): BillingCharge {
  return {
    subaccountCode: data?.subaccount?.subaccount_code ?? null,
    currency: data?.currency ?? null,
  };
}

function toBillingCycle(value: unknown): BillingCycle {
  return billingCycleEnum.enumValues.includes(value as BillingCycle)
    ? (value as BillingCycle)
    : 'monthly';
}

// A live store subscription keeps renewing on Apple's/Google's side, so a Paystack charge on top bills twice.
function assertNotBilledByAppStore(
  sub: { billingProvider: BillingProvider; status: SubscriptionStatus } | null,
): void {
  if (!sub || sub.billingProvider === 'paystack') return;
  if (sub.status !== 'active' && sub.status !== 'past_due') return;

  const store =
    sub.billingProvider === 'apple' ? 'the App Store' : 'Google Play';
  throw new BadRequestException(
    `This subscription is billed through ${store}. Change or renew it there instead.`,
  );
}

@Injectable()
export class SubscriptionPaymentService {
  private readonly logger = new Logger(SubscriptionPaymentService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly billingPaystack: BillingPaystackService,
    private readonly subscriptions: CompanySubscriptionsService,
    private readonly plans: SubscriptionPlansService,
    private readonly credits: CreditService,
    private readonly audit: AuditLogService,
    private readonly autoRenew: PaystackAutoRenewService,
  ) {}

  // ── Initiate plan subscription payment ───────────────────
  async initiate(
    companyId: string,
    userEmail: string,
    planId: string,
    billingCycle: BillingCycle,
    callbackUrl?: string,
    actor?: { id: string; ip?: string },
    // Ticked at checkout: charge this card automatically each cycle. Only a
    // literal true counts, so an old admin build that doesn't send it
    // leaves auto-renew off.
    autoRenew?: boolean,
  ) {
    assertNotBilledByAppStore(await this.subscriptions.getByCompany(companyId));

    const [plan] = await this.db
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.id, planId))
      .limit(1)
      .execute();

    if (!plan) throw new BadRequestException('Plan not found.');

    if (isEnterprisePlan(plan.name) || plan.name === 'Free') {
      throw new BadRequestException('This plan cannot be purchased online.');
    }

    const amountNGN = priceForCycle(plan, billingCycle);

    if (amountNGN <= 0) {
      throw new BadRequestException('Invalid plan amount.');
    }

    const reference = `SUB-${nanoid(12).toUpperCase()}`;

    const result = await this.billingPaystack.initializeTransaction({
      email: userEmail,
      amountNGN,
      reference,
      callbackUrl:
        callbackUrl ??
        `${process.env.CLIENT_DASHBOARD_URL}/billing?sub=success`,
      metadata: {
        companyId,
        planId,
        planName: plan.name,
        billingCycle,
        type: 'subscription_payment',
        autoRenew: autoRenew === true,
      },
    });

    this.logger.log(
      `[SubscriptionPayment] Initiated ${plan.name} ${billingCycle} for company ${companyId} ref: ${reference}`,
    );

    // Who committed the company to a plan, and to which one. Confirmation
    // arrives by webhook with no user attached, so the decision is logged
    // here where a person actually made it.
    if (actor) {
      await this.audit.logAction({
        action: 'create',
        entity: 'subscription_payment',
        userId: actor.id,
        companyId,
        ipAddress: actor.ip,
        details: `Started ${billingCycle} subscription to ${plan.name} (₦${amountNGN.toLocaleString()})`,
        changes: {
          planId,
          planName: plan.name,
          billingCycle,
          amountNGN,
          reference,
        },
      });
    }

    return {
      reference,
      authorizationUrl: result.data.authorizationUrl,
      accessCode: result.data.accessCode,
      planName: plan.name,
      amountNGN,
      billingCycle,
    };
  }

  // Billing shares a Paystack account with every storefront, so a shopper's charge verifies here too; only a full-price charge to SalesCenta itself buys a plan.
  private async assertPlanCharge(
    planId: string,
    billingCycle: BillingCycle,
    amountNGN: number,
    charge: BillingCharge,
    paystackReference: string,
  ) {
    const plan = await this.plans.getById(planId);
    const price = priceForCycle(plan, billingCycle);

    const problem =
      isEnterprisePlan(plan.name) || plan.name === 'Free'
        ? `${plan.name} cannot be bought online`
        : charge.subaccountCode
          ? `paid to merchant subaccount ${charge.subaccountCode}`
          : charge.currency && charge.currency !== 'NGN'
            ? `paid in ${charge.currency}`
            : !(price > 0) || amountNGN < price
              ? `paid ${amountNGN}, ${plan.name} ${billingCycle} costs ${price}`
              : null;

    if (problem) {
      this.logger.error(
        `[SubscriptionPayment][ALERT] refusing ${paystackReference}: ${problem}`,
      );
      throw new BadRequestException(
        'This payment cannot be used for a subscription.',
      );
    }

    return plan;
  }

  // ── Confirm after webhook charge.success ──────────────────
  async confirm(
    companyId: string,
    planId: string,
    billingCycle: BillingCycle,
    paystackReference: string,
    amountNGN: number,
    charge: BillingCharge,
    paystackCustomerCode?: string, // ← add
    // The card it was paid with, and whether auto-renew was chosen.
    autoRenew?: { card: PaystackCard; consent: boolean },
  ): Promise<void> {
    const plan = await this.assertPlanCharge(
      planId,
      billingCycle,
      amountNGN,
      charge,
      paystackReference,
    );

    // Idempotency gate: the invoice insert goes FIRST, racing on the
    // unique paystack_reference index. Whichever caller wins the insert
    // (client verify vs. webhook, retries, double-taps) performs the side
    // effects; everyone else sees the conflict and returns without
    // re-activating or double-crediting.
    const inserted = await this.db
      .insert(subscriptionInvoices)
      .values({
        companyId,
        type: 'subscription',
        status: 'paid',
        amountNGN,
        paystackReference,
        paidAt: new Date(),
      })
      .onConflictDoNothing({
        target: subscriptionInvoices.paystackReference,
      })
      .returning({ id: subscriptionInvoices.id })
      .execute();

    if (inserted.length === 0) {
      this.logger.warn(
        `[SubscriptionPayment] Already confirmed, skipping: ${paystackReference}`,
      );
      return;
    }

    // activate() clears the Paystack subscription references; the old ones
    // are needed to stop that subscription once this payment replaces it.
    const previous = await this.subscriptions.getByCompany(companyId);
    const card = autoRenew?.card ?? null;
    const reusableCard =
      card?.reusable === true && card.channel === 'card'
        ? card.authorization_code
        : undefined;

    await this.subscriptions.activate(
      companyId,
      planId,
      billingCycle,
      'paystack',
      {
        paystackCustomerCode, // ← save customer code
        // Kept even without auto-renew, so it can be turned on later
        // without paying again.
        paystackAuthorizationCode: reusableCard,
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
      `[SubscriptionPayment] Confirmed ${plan.name} for company ${companyId}`,
    );

    // Last, after the plan and credits: it never throws, and a problem there
    // only means no auto-renewal, never an unconfirmed payment.
    await this.autoRenew.afterCheckoutPayment(companyId, previous, {
      card,
      customerCode: paystackCustomerCode,
      consent: autoRenew?.consent === true,
    });
  }

  async verifyAndConfirm(companyId: string, reference: string): Promise<void> {
    const result = await this.billingPaystack.verifyTransaction(reference);

    if (!result.verified) {
      throw new BadRequestException(
        `Payment not verified. Status: ${result.status}`,
      );
    }

    const meta = result.metadata as any;
    const planId = meta?.planId;
    const billingCycle = toBillingCycle(meta?.billingCycle);
    const amountNGN = result.amountNGN ?? 0;
    const paystackCustomerCode = result.customer?.customer_code ?? undefined; // ← extract

    if (!planId) {
      throw new BadRequestException('Plan ID missing from payment metadata.');
    }

    // initiate() stamps the paying company on the charge; a charge another company started can't activate this one.
    if (meta?.companyId !== companyId) {
      this.logger.error(
        `[SubscriptionPayment][ALERT] company ${companyId} tried to confirm ${reference}, started by ${meta?.companyId ?? 'nobody'}`,
      );
      throw new BadRequestException(
        'This payment cannot be used for a subscription.',
      );
    }

    await this.confirm(
      companyId,
      planId,
      billingCycle,
      reference,
      amountNGN,
      billingChargeFrom(result.raw),
      paystackCustomerCode, // ← pass through
      {
        card: result.raw?.authorization ?? null,
        consent: meta?.autoRenew === true,
      },
    );
  }

  // subscription-payment.service.ts — add
  async initiateRenewal(
    companyId: string,
    userEmail: string,
    callbackUrl?: string,
  ): Promise<{ reference: string; authorizationUrl: string }> {
    // ── Get current subscription + plan ──────────────────────
    const sub = await this.subscriptions.getByCompanyOrThrow(companyId);
    assertNotBilledByAppStore(sub);
    // Paystack charges this card at the period end anyway, so paying now
    // as well would bill twice. Past due (a failed renewal) may pay by
    // hand; the payment then replaces the stuck subscription.
    if (sub.paystackSubscriptionCode && sub.status === 'active') {
      throw new BadRequestException(
        'Your plan renews automatically. Turn off auto-renew to pay another way.',
      );
    }
    const plan = await this.plans.getById(sub.planId);

    if (isEnterprisePlan(plan.name) || plan.name === 'Free') {
      throw new BadRequestException('This plan cannot be renewed online.');
    }

    const amountNGN = priceForCycle(plan, sub.billingCycle);

    if (amountNGN <= 0) {
      throw new BadRequestException('Invalid plan amount.');
    }

    const reference = `REN-${nanoid(12).toUpperCase()}`;

    const result = await this.billingPaystack.initializeTransaction({
      email: userEmail,
      amountNGN,
      reference,
      callbackUrl:
        callbackUrl ??
        `${process.env.CLIENT_DASHBOARD_URL}/billing?sub=success`,
      metadata: {
        companyId,
        planId: sub.planId,
        planName: plan.name,
        billingCycle: sub.billingCycle,
        type: 'subscription_payment', // ← same type so webhook/verify handles it
        // A past-due company on auto-renew pays its failed renewal here.
        // It chose auto-renew and hasn't turned it off, so the payment
        // replaces the stuck subscription with a fresh one, instead of
        // leaving it off.
        autoRenew: !!sub.paystackSubscriptionCode,
      },
    });

    this.logger.log(
      `[SubscriptionPayment] Renewal initiated ${plan.name} for company ${companyId} ref: ${reference}`,
    );

    return {
      reference,
      authorizationUrl: result.data.authorizationUrl,
    };
  }
}
