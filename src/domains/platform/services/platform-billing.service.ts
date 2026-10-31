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
  subscriptionInvoices,
  subscriptionPlans,
} from 'src/infrastructure/drizzle/schema';
import {
  dayToDate,
  extendTo,
  periodAfterPayment,
  SubscriptionChange,
} from '../billing-rules';

// The audit rows the billing page lists as "Changes made by support".
const AUDITED_ENTITIES = ['subscription', 'subscription_invoice'];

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
  history: {
    at: Date;
    action: string;
    entity: string;
    details: string | null;
    byName: string | null;
    byEmail: string | null;
  }[];
};

type Tx = Parameters<Parameters<db['transaction']>[0]>[0];

/**
 * A merchant's subscription and invoices from the support app's side, and
 * the changes support makes by hand: extend a subscription, record a bank
 * transfer against an invoice, mark one refunded.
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

    const [[sub], invoices, history] = await Promise.all([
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
    ]);

    return {
      companyId: company.id,
      companyName: company.name,
      ownerEmail: company.ownerEmail,
      subscription: sub ?? null,
      invoices,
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
   * paid without one.
   */
  async recordPayment(
    companyId: string,
    invoiceId: string,
    input: { actorId: string; paidAt: string; reference?: string | null },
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

      const reference = input.reference?.trim() || invoice.paystackReference;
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
    tx: Tx,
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

function isoDay(date: Date) {
  return date.toISOString().slice(0, 10);
}
