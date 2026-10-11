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
  ) {}

  // ── Initiate plan subscription payment ───────────────────
  async initiate(
    companyId: string,
    userEmail: string,
    planId: string,
    billingCycle: BillingCycle,
    callbackUrl?: string,
    actor?: { id: string; ip?: string },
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

    await this.subscriptions.activate(
      companyId,
      planId,
      billingCycle,
      'paystack',
      {
        // paystackSubscriptionCode not available on a one-time charge
        paystackCustomerCode, // ← save customer code
        // paystackEmailToken not available on a one-time charge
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
