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
}
