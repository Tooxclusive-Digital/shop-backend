// src/domains/subscriptions/services/subscription-plans.service.ts
import { Injectable, Inject, NotFoundException, Logger } from '@nestjs/common';
import { eq, or } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { subscriptionPlans } from 'src/infrastructure/drizzle/schema';
import { BillingCycle } from 'src/infrastructure/drizzle/schema/enum.schema';

@Injectable()
export class SubscriptionPlansService {
  private readonly logger = new Logger(SubscriptionPlansService.name);

  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  async getAll() {
    return this.db
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.isActive, true))
      .orderBy(subscriptionPlans.sortOrder)
      .execute();
  }

  async getById(id: string) {
    const [plan] = await this.db
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.id, id))
      .limit(1)
      .execute();

    if (!plan) throw new NotFoundException('Subscription plan not found.');
    return plan;
  }

  async getByName(name: string) {
    const [plan] = await this.db
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.name, name))
      .limit(1)
      .execute();

    return plan ?? null;
  }

  async getFreePlan() {
    const plan = await this.getByName('Free');
    if (!plan)
      throw new NotFoundException(
        'Free plan not found. Run the seed SQL first.',
      );
    return plan;
  }

  /**
   * Resolves an Apple App Store product ID (e.g.
   * "com.salescenta.app.sub.growth.quarterly") back to (plan, billingCycle)
   * — the mirror of paystackMonthlyPlanCode/paystackAnnualPlanCode lookups,
   * but across all four cycles since Apple has a real product per cycle.
   */
  async getByAppleProductId(productId: string): Promise<{
    plan: typeof subscriptionPlans.$inferSelect;
    billingCycle: BillingCycle;
  } | null> {
    const [plan] = await this.db
      .select()
      .from(subscriptionPlans)
      .where(
        or(
          eq(subscriptionPlans.appleMonthlyProductId, productId),
          eq(subscriptionPlans.appleQuarterlyProductId, productId),
          eq(subscriptionPlans.appleSemiannualProductId, productId),
          eq(subscriptionPlans.appleAnnualProductId, productId),
        ),
      )
      .limit(1)
      .execute();

    if (!plan) return null;

    const billingCycle: BillingCycle =
      plan.appleMonthlyProductId === productId
        ? 'monthly'
        : plan.appleQuarterlyProductId === productId
          ? 'quarterly'
          : plan.appleSemiannualProductId === productId
            ? 'semiannual'
            : 'annual';

    return { plan, billingCycle };
  }

  /** The Paystack plan that auto-renews (plan, cycle), or null if there's
   *  none yet, in which case auto-renew is unavailable for that cycle. */
  paystackPlanCodeFor(
    plan: typeof subscriptionPlans.$inferSelect,
    billingCycle: BillingCycle,
  ): string | null {
    const code = {
      monthly: plan.paystackMonthlyPlanCode,
      quarterly: plan.paystackQuarterlyPlanCode,
      semiannual: plan.paystackSemiannualPlanCode,
      annual: plan.paystackAnnualPlanCode,
    }[billingCycle];
    return code?.trim() || null;
  }

  /** Resolves a Paystack plan code back to (plan, billingCycle), mirroring
   *  getByAppleProductId: each cycle has its own Paystack plan. */
  async getByPaystackPlanCode(planCode: string): Promise<{
    plan: typeof subscriptionPlans.$inferSelect;
    billingCycle: BillingCycle;
  } | null> {
    const [plan] = await this.db
      .select()
      .from(subscriptionPlans)
      .where(
        or(
          eq(subscriptionPlans.paystackMonthlyPlanCode, planCode),
          eq(subscriptionPlans.paystackQuarterlyPlanCode, planCode),
          eq(subscriptionPlans.paystackSemiannualPlanCode, planCode),
          eq(subscriptionPlans.paystackAnnualPlanCode, planCode),
        ),
      )
      .limit(1)
      .execute();

    if (!plan) return null;

    const billingCycle: BillingCycle =
      plan.paystackMonthlyPlanCode === planCode
        ? 'monthly'
        : plan.paystackQuarterlyPlanCode === planCode
          ? 'quarterly'
          : plan.paystackSemiannualPlanCode === planCode
            ? 'semiannual'
            : 'annual';

    return { plan, billingCycle };
  }

  /**
   * Resolves a Google Play (productId, basePlanId) pair back to (plan,
   * billingCycle).
   *
   * Structurally different from getByAppleProductId above: Apple issues a
   * distinct product ID per cycle, so product ID alone identifies the
   * cycle. Google's model is one subscription (= one shared productId)
   * per tier holding multiple base plans, so productId alone only
   * narrows to a tier — the base plan ID is what actually picks the
   * cycle, and the two must be matched together or a purchase of
   * Growth's monthly base plan could be read back as Growth's quarterly
   * one. (Base plan IDs are not even guaranteed unique across tiers on
   * our side — see Starter's "quarterly-v2", created after the original
   * "quarterly" was set up with the wrong billing period; Play does not
   * allow a base plan ID to be edited, deleted, or reused, so the
   * mismatch is permanent and matching on productId scopes the search to
   * the right tier before basePlanId is even compared.)
   */
  async getByGoogleProductId(
    productId: string,
    basePlanId: string,
  ): Promise<{
    plan: typeof subscriptionPlans.$inferSelect;
    billingCycle: BillingCycle;
  } | null> {
    const [plan] = await this.db
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.googleProductId, productId))
      .limit(1)
      .execute();

    if (!plan) return null;

    const billingCycle: BillingCycle | null =
      plan.googleMonthlyBasePlanId === basePlanId
        ? 'monthly'
        : plan.googleQuarterlyBasePlanId === basePlanId
          ? 'quarterly'
          : plan.googleSemiannualBasePlanId === basePlanId
            ? 'semiannual'
            : plan.googleAnnualBasePlanId === basePlanId
              ? 'annual'
              : null;

    // productId matched a plan, but basePlanId didn't match any of ITS
    // four columns — e.g. Growth's productId paired with Starter's
    // "quarterly-v2" base plan ID. Treat as unresolved rather than
    // silently picking a cycle; a caller misreporting the cycle here
    // would activate the wrong billing period.
    if (!billingCycle) return null;

    return { plan, billingCycle };
  }
}
