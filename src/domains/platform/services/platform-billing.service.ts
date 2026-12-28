import { randomUUID } from 'crypto';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import {
  adminUsers,
  auditLogs,
  companies,
  companySubscriptions,
  creditBalance,
  creditTopupRequests,
  creditTransactions,
  subscriptionInvoices,
  subscriptionPlans,
} from 'src/infrastructure/drizzle/schema';
import { creditsForCycle } from 'src/domains/subscriptions/billing-cycle';
import { CreditService } from 'src/domains/subscriptions/credits/credits.service';
import { BillingPaystackService } from 'src/domains/subscriptions/services/billing-paystack.service';
import { CreditTopupService } from 'src/domains/subscriptions/services/credit-topup.service';
import {
  dayToDate,
  extendTo,
  periodAfterPayment,
  SubscriptionChange,
} from '../billing-rules';

// The audit rows the billing page lists as "Changes made by support".
const AUDITED_ENTITIES = ['subscription', 'subscription_invoice', 'credits'];

export type MerchantBilling = {
  companyId: string;
  companyName: string;
  ownerEmail: string | null;
  subscription: {
    id: string;
    planName: string | null;
    status: string;
    billingCycle: string;
    billingProvider: string;
    currentPeriodStart: Date | null;
    currentPeriodEnd: Date | null;
    trialEndsAt: Date | null;
    autoRenew: boolean;
  } | null;
  invoices: {
    id: string;
    number: string | null;
    type: string;
    status: string;
    amountNGN: number;
    periodStart: Date | null;
    periodEnd: Date | null;
    dueAt: Date | null;
    paidAt: Date | null;
    reference: string | null;
    createdAt: Date;
  }[];
  credits: {
    balance: number;
    lifetime: number;
    /** What their plan gives for one billing cycle; 0 for none. */
    planCredits: number;
    recent: {
      id: string;
      at: Date;
      type: string;
      amount: number;
      balanceAfter: number;
      note: string | null;
      referenceType: string | null;
    }[];
    /** Purchases started but never confirmed as paid. */
    unfinished: {
      id: string;
      credits: number;
      amountNGN: number;
      status: string;
      reference: string;
      createdAt: Date;
    }[];
  };
  history: {
    at: Date;
    action: string;
    entity: string;
    details: string | null;
    byName: string | null;
    byEmail: string | null;
  }[];
};

/** Paystack's statuses that mean no money is coming, and why. */
const NOT_PAID: Record<string, string> = {
  abandoned: 'they left before paying',
  failed: 'the payment failed',
  reversed: 'Paystack sent the money back',
};

/** A transfer's reference when support hasn't typed the bank's own. */
function transferReference(invoiceNumber: string | null) {
  return `TRF-${invoiceNumber ?? randomUUID().slice(0, 8).toUpperCase()}`;
}

type Tx = Parameters<Parameters<db['transaction']>[0]>[0];

/**
 * A merchant's subscription and invoices from the support app's side, and
 * the changes support makes by hand: extend a subscription, record a bank
 * transfer against an invoice, mark one refunded, add or take back credits,
 * and settle a credit purchase that never completed.
 *
 * These replace editing company_subscriptions and subscription_invoices in
 * SQL. Each one is owner-only, keeps the invoice and the subscription in
 * step, and leaves a row in audit_logs with who did it and why.
 */
@Injectable()
export class PlatformBillingService {
  private readonly logger = new Logger(PlatformBillingService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly credits: CreditService,
    private readonly topups: CreditTopupService,
    private readonly paystack: BillingPaystackService,
  ) {}

  async getBilling(companyId: string): Promise<MerchantBilling> {
    const [company] = await this.db
      .select({
        id: companies.id,
        name: companies.name,
        // Qualified by hand: with one table in FROM, drizzle writes a
        // column as a bare "id", which the subquery's joins make ambiguous.
        ownerEmail: sql<string | null>`(
          select u.email from users u
          join company_roles r on r.id = u.company_role_id
          where u.company_id = "companies"."id" and r.name = 'owner' and u.is_active
          order by u.created_at asc limit 1
        )`,
      })
      .from(companies)
      .where(and(eq(companies.id, companyId), isNull(companies.deletedAt)))
      .limit(1)
      .execute();
    if (!company) throw new NotFoundException('Merchant not found');

    const [[subRow], invoices, history, [balance], recentCredits, unfinished] =
      await Promise.all([
        this.db
          .select({
            id: companySubscriptions.id,
            planName: subscriptionPlans.name,
            status: companySubscriptions.status,
            billingCycle: companySubscriptions.billingCycle,
            billingProvider: companySubscriptions.billingProvider,
            currentPeriodStart: companySubscriptions.currentPeriodStart,
            currentPeriodEnd: companySubscriptions.currentPeriodEnd,
            trialEndsAt: companySubscriptions.trialEndsAt,
            monthlyCredits: subscriptionPlans.monthlyCredits,
            autoRenew: sql<boolean>`${companySubscriptions.paystackSubscriptionCode} is not null`,
          })
          .from(companySubscriptions)
          .leftJoin(
            subscriptionPlans,
            eq(subscriptionPlans.id, companySubscriptions.planId),
          )
          .where(eq(companySubscriptions.companyId, companyId))
          .limit(1)
          .execute(),
        this.db
          .select({
            id: subscriptionInvoices.id,
            number: subscriptionInvoices.number,
            type: subscriptionInvoices.type,
            status: subscriptionInvoices.status,
            amountNGN: subscriptionInvoices.amountNGN,
            periodStart: subscriptionInvoices.periodStart,
            periodEnd: subscriptionInvoices.periodEnd,
            dueAt: subscriptionInvoices.dueAt,
            paidAt: subscriptionInvoices.paidAt,
            reference: subscriptionInvoices.paystackReference,
            createdAt: subscriptionInvoices.createdAt,
          })
          .from(subscriptionInvoices)
          .where(eq(subscriptionInvoices.companyId, companyId))
          .orderBy(desc(subscriptionInvoices.createdAt))
          .execute(),
        this.db
          .select({
            at: auditLogs.timestamp,
            action: auditLogs.action,
            entity: auditLogs.entity,
            details: auditLogs.details,
            byName: adminUsers.name,
            byEmail: adminUsers.email,
          })
          .from(auditLogs)
          .leftJoin(adminUsers, eq(adminUsers.id, auditLogs.actingAdminUserId))
          .where(
            and(
              eq(auditLogs.companyId, companyId),
              inArray(auditLogs.entity, AUDITED_ENTITIES),
              isNotNull(auditLogs.actingAdminUserId),
            ),
          )
          .orderBy(desc(auditLogs.timestamp))
          .limit(50)
          .execute(),
        // Straight from the tables, not the merchant's cached copy: support
        // is here because something looks wrong.
        this.db
          .select({
            balance: creditBalance.balance,
            lifetime: creditBalance.lifetimeCredits,
          })
          .from(creditBalance)
          .where(eq(creditBalance.companyId, companyId))
          .limit(1)
          .execute(),
        this.db
          .select({
            id: creditTransactions.id,
            at: creditTransactions.createdAt,
            type: creditTransactions.type,
            amount: creditTransactions.amount,
            balanceAfter: creditTransactions.balanceAfter,
            note: creditTransactions.note,
            referenceType: creditTransactions.referenceType,
          })
          .from(creditTransactions)
          .where(eq(creditTransactions.companyId, companyId))
          .orderBy(desc(creditTransactions.createdAt))
          .limit(20)
          .execute(),
        this.db
          .select({
            id: creditTopupRequests.id,
            credits: creditTopupRequests.credits,
            amountNGN: creditTopupRequests.amountNGN,
            status: creditTopupRequests.status,
            reference: creditTopupRequests.paystackReference,
            createdAt: creditTopupRequests.createdAt,
          })
          .from(creditTopupRequests)
          .where(
            and(
              eq(creditTopupRequests.companyId, companyId),
              eq(creditTopupRequests.status, 'pending'),
            ),
          )
          .orderBy(desc(creditTopupRequests.createdAt))
          .limit(20)
          .execute(),
      ]);

    const { monthlyCredits = null, ...sub } = subRow ?? {};

    return {
      companyId: company.id,
      companyName: company.name,
      ownerEmail: company.ownerEmail,
      subscription: subRow ? (sub as MerchantBilling['subscription']) : null,
      invoices,
      credits: {
        balance: balance?.balance ?? 0,
        lifetime: balance?.lifetime ?? 0,
        planCredits: subRow
          ? creditsForCycle(
              { monthlyCredits: monthlyCredits ?? 0 },
              subRow.billingCycle,
            )
          : 0,
        recent: recentCredits,
        unfinished,
      },
      history,
    };
  }

  /** A free month, goodwill or a longer trial: a new end date, no invoice. */
  async extend(
    companyId: string,
    input: { actorId: string; periodEnd: string; reason: string },
  ): Promise<MerchantBilling> {
    await this.assertOwner(input.actorId);
    const newEnd = this.parseDay(input.periodEnd);

    await this.db.transaction(async (tx) => {
      const sub = await this.lockSubscription(tx, companyId);

      let change: SubscriptionChange;
      try {
        change = extendTo(sub, newEnd);
      } catch (err: any) {
        throw new BadRequestException(err.message);
      }

      await tx
        .update(companySubscriptions)
        .set({ ...change, updatedAt: new Date() })
        .where(eq(companySubscriptions.id, sub.id))
        .execute();

      await this.audit(tx, {
        companyId,
        actorId: input.actorId,
        entity: 'subscription',
        entityId: sub.id,
        action: 'extend',
        details: `Extended to ${input.periodEnd}: ${input.reason.trim()}`,
        changes: { before: datesOf(sub), after: change },
      });
    });

    await this.cache.bumpCompanyVersion(companyId);
    this.logger.log(
      `Subscription for ${companyId} extended to ${input.periodEnd} by ${input.actorId}`,
    );
    return this.getBilling(companyId);
  }

  /**
   * A bank transfer (or any payment outside Paystack) against an invoice:
   * the invoice is paid on that date, and the subscription moves onto the
   * period it covers. Also fills in the date on an invoice that was marked
   * paid without one. With addPlanCredits, the plan's credits for the cycle
   * are added in the same step, as a card payment does by itself.
   */
  async recordPayment(
    companyId: string,
    invoiceId: string,
    input: {
      actorId: string;
      paidAt: string;
      reference?: string | null;
      addPlanCredits?: boolean;
    },
  ): Promise<MerchantBilling> {
    await this.assertOwner(input.actorId);
    const paidAt = this.parseDay(input.paidAt);
    if (paidAt.getTime() > Date.now() + 24 * 60 * 60 * 1000) {
      throw new BadRequestException("A payment date can't be in the future");
    }

    await this.db.transaction(async (tx) => {
      const [invoice] = await tx
        .select()
        .from(subscriptionInvoices)
        .where(
          and(
            eq(subscriptionInvoices.id, invoiceId),
            eq(subscriptionInvoices.companyId, companyId),
          ),
        )
        .for('update')
        .execute();
      if (!invoice) throw new NotFoundException('Invoice not found');

      if (invoice.type !== 'subscription') {
        throw new BadRequestException(
          'Only subscription invoices can be paid here',
        );
      }
      const missingDate = invoice.status === 'paid' && !invoice.paidAt;
      if (invoice.status !== 'open' && !missingDate) {
        throw new BadRequestException(`This invoice is ${invoice.status}`);
      }

      const reference =
        input.reference?.trim() ||
        invoice.paystackReference ||
        transferReference(invoice.number);
      await tx
        .update(subscriptionInvoices)
        .set({
          status: 'paid',
          paidAt,
          paystackReference: reference,
          updatedAt: new Date(),
        })
        .where(eq(subscriptionInvoices.id, invoice.id))
        .execute();

      const sub = await this.lockSubscription(tx, companyId);
      const move = periodAfterPayment(sub, invoice);
      if (move) {
        await tx
          .update(companySubscriptions)
          .set({ ...move, updatedAt: new Date() })
          .where(eq(companySubscriptions.id, sub.id))
          .execute();
      }

      let creditsAdded = 0;
      if (input.addPlanCredits) {
        const [plan] = await tx
          .select({
            name: subscriptionPlans.name,
            monthlyCredits: subscriptionPlans.monthlyCredits,
          })
          .from(subscriptionPlans)
          .where(eq(subscriptionPlans.id, sub.planId))
          .limit(1)
          .execute();
        creditsAdded = plan ? creditsForCycle(plan, sub.billingCycle) : 0;
        if (creditsAdded > 0) {
          await this.credits.topUpIn(
            tx,
            companyId,
            creditsAdded,
            'email',
            `Plan credits: ${plan.name}`,
          );
        }
      }

      await this.audit(tx, {
        companyId,
        actorId: input.actorId,
        entity: 'subscription_invoice',
        entityId: invoice.id,
        action: 'record_payment',
        details: [
          `${invoice.number ?? 'Invoice'} paid ${input.paidAt}`,
          reference ? `ref ${reference}` : null,
          move?.currentPeriodEnd
            ? `next payment due ${isoDay(move.currentPeriodEnd)}`
            : null,
          creditsAdded ? `${count(creditsAdded)} plan credits added` : null,
        ]
          .filter(Boolean)
          .join(', '),
        changes: {
          invoice: {
            before: {
              status: invoice.status,
              paidAt: invoice.paidAt,
              reference: invoice.paystackReference,
            },
            after: { status: 'paid', paidAt, reference },
          },
          subscription: move ? { before: datesOf(sub), after: move } : null,
          creditsAdded,
        },
      });
    });

    await this.cache.bumpCompanyVersion(companyId);
    return this.getBilling(companyId);
  }

  /** Money given back. The subscription is left as it is. */
  async refund(
    companyId: string,
    invoiceId: string,
    input: { actorId: string; reason: string },
  ): Promise<MerchantBilling> {
    await this.assertOwner(input.actorId);

    await this.db.transaction(async (tx) => {
      const [invoice] = await tx
        .select()
        .from(subscriptionInvoices)
        .where(
          and(
            eq(subscriptionInvoices.id, invoiceId),
            eq(subscriptionInvoices.companyId, companyId),
          ),
        )
        .for('update')
        .execute();
      if (!invoice) throw new NotFoundException('Invoice not found');
      if (invoice.status !== 'paid') {
        throw new BadRequestException('Only a paid invoice can be refunded');
      }

      await tx
        .update(subscriptionInvoices)
        .set({ status: 'refunded', updatedAt: new Date() })
        .where(eq(subscriptionInvoices.id, invoice.id))
        .execute();

      await this.audit(tx, {
        companyId,
        actorId: input.actorId,
        entity: 'subscription_invoice',
        entityId: invoice.id,
        action: 'refund',
        details: `${invoice.number ?? 'Invoice'} refunded: ${input.reason.trim()}`,
        changes: { before: { status: 'paid' }, after: { status: 'refunded' } },
      });
    });

    return this.getBilling(companyId);
  }

  /**
   * Credits added or taken back by hand: goodwill, a purchase paid some
   * other way, or undoing a mistake.
   */
  async changeCredits(
    companyId: string,
    input: {
      actorId: string;
      direction: 'add' | 'remove';
      amount: number;
      reason: string;
    },
  ): Promise<MerchantBilling> {
    await this.assertOwner(input.actorId);
    await this.assertMerchant(companyId);
    const reason = input.reason.trim();
    const adding = input.direction === 'add';

    await this.db.transaction(async (tx) => {
      const { transaction, balance } = adding
        ? await this.credits.topUpIn(
            tx,
            companyId,
            input.amount,
            'email',
            reason,
          )
        : await this.credits.removeIn(
            tx,
            companyId,
            input.amount,
            'email',
            reason,
          );

      await this.audit(tx, {
        companyId,
        actorId: input.actorId,
        entity: 'credits',
        entityId: transaction.id,
        action: adding ? 'add_credits' : 'remove_credits',
        details: `${count(input.amount)} credits: ${reason}`,
        changes: { amount: transaction.amount, balanceAfter: balance },
      });
    });

    await this.cache.bumpCompanyVersion(companyId);
    return this.getBilling(companyId);
  }

  /**
   * Asks Paystack whether a purchase that never completed was paid. If it
   * was, the credits and its invoice are added as the webhook would have
   * done. If they gave up or it failed, the purchase is cancelled; money
   * that still arrives later is added by the webhook all the same.
   */
  async checkTopup(
    companyId: string,
    topupId: string,
    input: { actorId: string },
  ): Promise<{
    added: boolean;
    cancelled: boolean;
    paystackStatus: string | null;
  }> {
    await this.assertOwner(input.actorId);

    const [request] = await this.db
      .select()
      .from(creditTopupRequests)
      .where(
        and(
          eq(creditTopupRequests.id, topupId),
          // Scoped to the merchant whose page it was opened from.
          eq(creditTopupRequests.companyId, companyId),
        ),
      )
      .limit(1)
      .execute();
    if (!request) throw new NotFoundException('Credit purchase not found');
    if (request.status === 'refunded') {
      throw new BadRequestException('This purchase was refunded');
    }
    if (request.status === 'paid') {
      return { added: true, cancelled: false, paystackStatus: 'success' };
    }

    const result = await this.paystack.verifyTransaction(
      request.paystackReference,
    );
    if (!result.verified) {
      const why = NOT_PAID[result.status ?? ''];
      if (why) {
        await this.cancelTopup(request, input.actorId, why);
      }
      return {
        added: false,
        cancelled: !!why,
        paystackStatus: result.status,
      };
    }
    if (result.amountNGN !== null && result.amountNGN < request.amountNGN) {
      throw new BadRequestException(
        `Paystack received ₦${count(result.amountNGN)}, not ₦${count(request.amountNGN)}. Add the right credits by hand.`,
      );
    }

    await this.topups.confirm(request.paystackReference);
    await this.audit(this.db, {
      companyId,
      actorId: input.actorId,
      entity: 'credits',
      entityId: request.id,
      action: 'confirm_topup',
      details: `${count(request.credits)} credits, ref ${request.paystackReference}`,
      changes: { before: request.status, after: 'paid' },
    });
    return { added: true, cancelled: false, paystackStatus: result.status };
  }

  private async cancelTopup(
    request: typeof creditTopupRequests.$inferSelect,
    actorId: string,
    why: string,
  ) {
    await this.db.transaction(async (tx) => {
      const cancelled = await tx
        .update(creditTopupRequests)
        .set({ status: 'failed', updatedAt: new Date() })
        .where(
          and(
            eq(creditTopupRequests.id, request.id),
            // A payment landing at this moment wins.
            eq(creditTopupRequests.status, 'pending'),
          ),
        )
        .returning({ id: creditTopupRequests.id })
        .execute();
      if (cancelled.length === 0) return;

      await this.audit(tx, {
        companyId: request.companyId,
        actorId,
        entity: 'credits',
        entityId: request.id,
        action: 'cancel_topup',
        details: `${count(request.credits)} credits, ref ${request.paystackReference}: ${why}`,
        changes: { before: 'pending', after: 'failed' },
      });
    });
  }

  private async assertMerchant(companyId: string) {
    const [company] = await this.db
      .select({ id: companies.id })
      .from(companies)
      .where(and(eq(companies.id, companyId), isNull(companies.deletedAt)))
      .limit(1)
      .execute();
    if (!company) throw new NotFoundException('Merchant not found');
  }

  private async assertOwner(actorId: string) {
    const [actor] = await this.db
      .select({ role: adminUsers.role })
      .from(adminUsers)
      .where(eq(adminUsers.id, actorId))
      .limit(1)
      .execute();
    if (actor?.role !== 'owner') {
      throw new ForbiddenException('Only an owner can change billing');
    }
  }

  private parseDay(day: string): Date {
    try {
      return dayToDate(day);
    } catch (err: any) {
      throw new BadRequestException(err.message);
    }
  }

  private async lockSubscription(tx: Tx, companyId: string) {
    const [sub] = await tx
      .select()
      .from(companySubscriptions)
      .where(eq(companySubscriptions.companyId, companyId))
      .for('update')
      .execute();
    if (!sub) throw new NotFoundException('This merchant has no subscription');
    return sub;
  }

  private async audit(
    tx: Tx | db,
    row: {
      companyId: string;
      actorId: string;
      entity: string;
      entityId: string;
      action: string;
      details: string;
      changes: unknown;
    },
  ) {
    await tx
      .insert(auditLogs)
      .values({
        companyId: row.companyId,
        userId: null,
        actingAdminUserId: row.actorId,
        entity: row.entity,
        entityId: row.entityId,
        action: row.action,
        details: row.details,
        changes: row.changes,
      })
      .execute();
  }
}

function datesOf(sub: {
  status: string;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  trialEndsAt: Date | null;
}) {
  return {
    status: sub.status,
    currentPeriodStart: sub.currentPeriodStart,
    currentPeriodEnd: sub.currentPeriodEnd,
    trialEndsAt: sub.trialEndsAt,
  };
}

function count(n: number) {
  return n.toLocaleString('en-NG');
}

function isoDay(date: Date) {
  return date.toISOString().slice(0, 10);
}
