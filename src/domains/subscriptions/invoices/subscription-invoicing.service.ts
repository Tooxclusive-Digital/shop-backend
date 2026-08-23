import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, gte, lte } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companySubscriptions,
  subscriptionAddons,
  subscriptionInvoices,
  subscriptionInvoiceCounters,
  subscriptionPlans,
} from 'src/infrastructure/drizzle/schema';
import { sql } from 'drizzle-orm';
import { priceForCycle, addBillingCycle } from '../billing-cycle';

export type InvoiceLine = {
  description: string;
  period: string;
  qty: number;
  unit: number;
  amount: number;
};

/**
 * How many days before a period ends the next invoice is issued.
 *
 * Short enough that an invoice is not sitting open for weeks, long enough
 * that a finance team has time to act on it before the period starts.
 */
const ISSUE_LEAD_DAYS = 7;

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Issuing subscription invoices ahead of payment.
 *
 * Until now subscription_invoices only ever recorded payments that had
 * already happened, so a merchant's finance team could see what they had
 * paid but never what they owed — which is what they need to raise a
 * purchase order against.
 */
@Injectable()
export class SubscriptionInvoicingService {
  private readonly logger = new Logger(SubscriptionInvoicingService.name);

  constructor(@Inject(DRIZZLE) private readonly drizzle: db) {}

  /**
   * The lines a company is billed for a given period.
   *
   * The subscription itself, plus any add-on whose term covers the
   * period. Add-ons are negotiated arrangements — a project repaid in
   * instalments — kept as their own line rather than folded into the
   * plan price, so the invoice says what it is charging for and the
   * revenue stays separable from subscription income.
   */
  async linesFor(
    companyId: string,
    periodStart: Date,
    periodEnd: Date,
  ): Promise<InvoiceLine[]> {
    const label = `${isoDay(periodStart)} – ${isoDay(periodEnd)}`;
    const lines: InvoiceLine[] = [];

    const [sub] = await this.drizzle
      .select({
        plan: subscriptionPlans.name,
        cycle: companySubscriptions.billingCycle,
        monthly: subscriptionPlans.monthlyPriceNGN,
        quarterly: subscriptionPlans.quarterlyPriceNGN,
        semiannual: subscriptionPlans.semiannualPriceNGN,
        annual: subscriptionPlans.annualPriceNGN,
      })
      .from(companySubscriptions)
      .leftJoin(
        subscriptionPlans,
        eq(subscriptionPlans.id, companySubscriptions.planId),
      )
      .where(eq(companySubscriptions.companyId, companyId))
      .limit(1);

    if (sub) {
      const amount = priceForCycle(
        {
          monthlyPriceNGN: sub.monthly ?? 0,
          quarterlyPriceNGN: sub.quarterly ?? 0,
          semiannualPriceNGN: sub.semiannual ?? 0,
          annualPriceNGN: sub.annual ?? 0,
        },
        sub.cycle,
      );
      lines.push({
        description: `${sub.plan ?? 'Subscription'} plan`,
        period: label,
        qty: 1,
        unit: amount,
        amount,
      });
    }

    // Active for this period: the term must have started by the period's
    // start and not yet ended. Comparing against the period rather than
    // today means a re-issued invoice bills the same lines it did
    // originally, instead of whatever happens to be active now.
    const addons = await this.drizzle
      .select({
        description: subscriptionAddons.description,
        amountNGN: subscriptionAddons.amountNGN,
      })
      .from(subscriptionAddons)
      .where(
        and(
          eq(subscriptionAddons.companyId, companyId),
          lte(subscriptionAddons.startsAt, isoDay(periodStart)),
          gte(subscriptionAddons.endsAt, isoDay(periodStart)),
        ),
      );

    for (const a of addons) {
      const amount = Number(a.amountNGN);
      lines.push({
        description: a.description,
        period: label,
        qty: 1,
        unit: amount,
        amount,
      });
    }

    return lines;
  }

  /**
   * Takes the next invoice number for a year.
   *
   * UPDATE ... RETURNING rather than read-then-write: the read-then-write
   * form lets two concurrent runs take the same number, and an invoice
   * number that repeats is worse than one that skips.
   *
   * The year row is created on first use, so January needs no setup.
   */
  private async nextInvoiceNumber(year: number): Promise<string> {
    await this.drizzle
      .insert(subscriptionInvoiceCounters)
      .values({ year, nextNumber: 1 })
      .onConflictDoNothing();

    const [row] = await this.drizzle
      .update(subscriptionInvoiceCounters)
      .set({ nextNumber: sql`${subscriptionInvoiceCounters.nextNumber} + 1` })
      .where(eq(subscriptionInvoiceCounters.year, year))
      .returning({ taken: subscriptionInvoiceCounters.nextNumber });

    // RETURNING gives the post-increment value, so the number this
    // invoice takes is one below it.
    const taken = Number(row?.taken ?? 1) - 1;
    return `SC-${year}-${String(taken).padStart(4, '0')}`;
  }

  /**
   * Issues invoices for subscriptions whose period ends soon.
   *
   * Idempotent by period: re-running finds the existing invoice and does
   * nothing. The cron runs daily, so without that check a subscription
   * would collect seven invoices during its lead window.
   */
  async issueUpcoming(now = new Date()): Promise<number> {
    const windowEnd = new Date(now);
    windowEnd.setDate(windowEnd.getDate() + ISSUE_LEAD_DAYS);

    const due = await this.drizzle
      .select({
        subscriptionId: companySubscriptions.id,
        companyId: companySubscriptions.companyId,
        cycle: companySubscriptions.billingCycle,
        periodEnd: companySubscriptions.currentPeriodEnd,
      })
      .from(companySubscriptions)
      .leftJoin(
        subscriptionPlans,
        eq(subscriptionPlans.id, companySubscriptions.planId),
      )
      .where(
        and(
          eq(companySubscriptions.status, 'active'),
          gte(companySubscriptions.currentPeriodEnd, now),
          lte(companySubscriptions.currentPeriodEnd, windowEnd),
          // Enterprise only. Every other plan is charged automatically
          // through Paystack, and its webhook writes a fresh paid row
          // rather than closing an existing one — so an invoice issued
          // ahead of payment would sit open forever with the real
          // payment recorded beside it. Enterprise pays by transfer,
          // which is the case that needs a bill in advance.
          eq(subscriptionPlans.name, 'Enterprise'),
        ),
      );

    let issued = 0;

    for (const s of due) {
      if (!s.periodEnd) continue;

      // The period this invoice covers begins when the current one ends.
      const periodStart = new Date(s.periodEnd);
      const periodEnd = addBillingCycle(periodStart, s.cycle);
      periodEnd.setDate(periodEnd.getDate() - 1);

      const [existing] = await this.drizzle
        .select({ id: subscriptionInvoices.id })
        .from(subscriptionInvoices)
        .where(
          and(
            eq(subscriptionInvoices.subscriptionId, s.subscriptionId),
            eq(subscriptionInvoices.periodStart, periodStart),
          ),
        )
        .limit(1);

      if (existing) continue;

      const lines = await this.linesFor(s.companyId, periodStart, periodEnd);
      const total = lines.reduce((sum, l) => sum + l.amount, 0);
      if (!total) continue;

      const number = await this.nextInvoiceNumber(periodStart.getFullYear());

      await this.drizzle.insert(subscriptionInvoices).values({
        number,
        companyId: s.companyId,
        subscriptionId: s.subscriptionId,
        type: 'subscription',
        status: 'open',
        amountNGN: total,
        periodStart,
        periodEnd,
        // Due when the period begins: the service is paid for up front.
        dueAt: periodStart,
        paystackReference: null,
      });

      issued += 1;
      this.logger.log(
        `Issued invoice for company ${s.companyId}, period ${isoDay(periodStart)} — ₦${total.toLocaleString()}`,
      );
    }

    return issued;
  }
}
