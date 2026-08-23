import { BillingCycle } from 'src/infrastructure/drizzle/schema/enum.schema';
import { SubscriptionPlan } from 'src/infrastructure/drizzle/schema/subscriptions/subscription-plans.schema';

/**
 * Single source of truth for billing-cycle math and pricing lookup.
 * Every site that used to branch `cycle === 'annual' ? x : y` should use
 * this instead — the old two-branch shape silently billed
 * quarterly/semiannual subscribers at the monthly rate/period, since
 * anything that wasn't 'annual' fell through to 'monthly'.
 */
export const BILLING_CYCLES: Record<
  BillingCycle,
  { months: number; priceColumn: keyof SubscriptionPlan; label: string }
> = {
  monthly: { months: 1, priceColumn: 'monthlyPriceNGN', label: 'Monthly' },
  quarterly: {
    months: 3,
    priceColumn: 'quarterlyPriceNGN',
    label: 'Quarterly',
  },
  semiannual: {
    months: 6,
    priceColumn: 'semiannualPriceNGN',
    label: 'Every 6 months',
  },
  annual: { months: 12, priceColumn: 'annualPriceNGN', label: 'Annual' },
};

type CyclePrices = {
  monthlyPriceNGN: number;
  quarterlyPriceNGN: number;
  semiannualPriceNGN: number;
  annualPriceNGN: number;
};

/** Price for a plan at a given billing cycle, in NGN (major units). */
export function priceForCycle(plan: CyclePrices, cycle: BillingCycle): number {
  const column = BILLING_CYCLES[cycle].priceColumn;
  return Number(plan[column as keyof CyclePrices] ?? 0);
}

/** Advances a date by one billing cycle's length, in calendar months. */
export function addBillingCycle(date: Date, cycle: BillingCycle): Date {
  const next = new Date(date);
  next.setMonth(next.getMonth() + BILLING_CYCLES[cycle].months);
  return next;
}

/**
 * Credits granted for one full billing cycle. monthlyCredits is
 * month-denominated, so a quarterly subscriber gets 3x, annual gets 12x —
 * without this, every cycle length was granting exactly one month's worth
 * regardless of how much was actually paid for.
 */
export function creditsForCycle(
  plan: Pick<SubscriptionPlan, 'monthlyCredits'>,
  cycle: BillingCycle,
): number {
  return plan.monthlyCredits * BILLING_CYCLES[cycle].months;
}
