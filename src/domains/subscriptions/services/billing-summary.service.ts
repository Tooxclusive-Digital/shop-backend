// src/domains/subscriptions/services/billing-summary.service.ts
import { Injectable, Inject } from '@nestjs/common';
import { eq, desc } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  companySubscriptions,
  creditTopupRequests,
  subscriptionInvoices,
} from 'src/infrastructure/drizzle/schema';
import { SubscriptionPlansService } from './subscription-plans.service';
import { PaystackAutoRenewService } from './paystack-auto-renew.service';

@Injectable()
export class BillingSummaryService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly plans: SubscriptionPlansService,
    private readonly autoRenew: PaystackAutoRenewService,
  ) {}

  async get(companyId: string) {
    // ── All in parallel ───────────────────────────────────────
    const [subRows, topups, invoices, allPlans] = await Promise.all([
      this.db
        .select()
        .from(companySubscriptions)
        .where(eq(companySubscriptions.companyId, companyId))
        .limit(1)
        .execute(),

      this.db
        .select()
        .from(creditTopupRequests)
        .where(eq(creditTopupRequests.companyId, companyId))
        .orderBy(desc(creditTopupRequests.createdAt))
        .execute(),

      this.db
        .select()
        .from(subscriptionInvoices)
        .where(eq(subscriptionInvoices.companyId, companyId))
        .orderBy(desc(subscriptionInvoices.createdAt))
        .execute(),

      this.plans.getAll(),
    ]);

    // The stored card is only for charging from the backend; it doesn't
    // go to the browser.
    const row = subRows[0] ?? null;
    const sub = row
      ? (({ paystackAuthorizationCode: _card, ...rest }) => rest)(row)
      : null;
    const plan = sub
      ? (allPlans.find((p) => p.id === sub.planId) ?? null)
      : null;

    return {
      subscription: sub && plan ? { ...sub, plan } : null,
      plans: allPlans,
      topups,
      invoices,
      // The checkout's auto-renew checkbox shows only while this is true
      // (the kill switch), and for a plan and cycle with a Paystack plan.
      autoRenewAvailable: this.autoRenew.isEnabledFor(companyId),
      autoRenewOn:
        row?.billingProvider === 'paystack' && !!row.paystackSubscriptionCode,
      // Turn on reuses the card from the last card payment (the same check
      // as PaystackAutoRenewService.turnOn), so the billing page only
      // offers it once there is one.
      autoRenewCardOnFile:
        !!row?.paystackAuthorizationCode && !!row.paystackCustomerCode,
    };
  }
}
