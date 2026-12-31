import { addBillingCycle } from 'src/domains/subscriptions/billing-cycle';
import type { BillingCycle } from 'src/infrastructure/drizzle/schema/enum.schema';

/**
 * What support can change about a merchant's subscription by hand, as pure
 * rules: the service runs them inside a transaction and records the result.
 */

export type SubscriptionStatus =
  | 'trialing'
  | 'active'
  | 'past_due'
  | 'cancelled'
  | 'expired';

export type SubscriptionDates = {
  status: SubscriptionStatus;
  billingCycle: BillingCycle;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  trialEndsAt: Date | null;
};

export type SubscriptionChange = Partial<
  Pick<
    SubscriptionDates,
    'status' | 'currentPeriodStart' | 'currentPeriodEnd' | 'trialEndsAt'
  >
>;

/** A YYYY-MM-DD from the support app, as midnight UTC like the rest. */
export function dayToDate(day: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new Error(`Not a date: ${day}`);
  }
  const date = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) throw new Error(`Not a date: ${day}`);
  return date;
}

/**
 * Where a subscription moves once the invoice for a period is paid: onto
 * that period. An invoice's period end is its last paid day ("Oct 31 – Nov
 * 30"), and a subscription's is the day the next one is due, so the
 * subscription runs to the day after; an invoice without an end covers one
 * billing cycle, as a renewal does. Null when there's nothing to move: the
 * invoice has no period, or the subscription already runs past it.
 */
export function periodAfterPayment(
  sub: SubscriptionDates,
  invoice: { periodStart: Date | null; periodEnd: Date | null },
): SubscriptionChange | null {
  if (!invoice.periodStart) return null;

  const end = invoice.periodEnd
    ? new Date(invoice.periodEnd.getTime() + 24 * 60 * 60 * 1000)
    : addBillingCycle(invoice.periodStart, sub.billingCycle);
  if (sub.currentPeriodEnd && end <= sub.currentPeriodEnd) return null;

  return {
    status: 'active',
    currentPeriodStart: invoice.periodStart,
    currentPeriodEnd: end,
    trialEndsAt: null,
  };
}

/**
 * A subscription carried to a new end date without a payment: a free
 * month, goodwill, or a longer trial. A trial (running or lapsed) stays a
 * trial; anything else becomes active until that date.
 *
 * A trial runs through its last day: it's locked by the first daily check
 * after it ends, so ending at midnight as the day began cost the merchant
 * that day. A subscription's end is the day the next payment is due, with
 * days of grace after it, so it stays at midnight.
 */
export function extendTo(
  sub: SubscriptionDates,
  newEnd: Date,
  now = new Date(),
): SubscriptionChange {
  if (sub.status === 'cancelled') {
    throw new Error(
      'This subscription was cancelled. The merchant needs to subscribe again.',
    );
  }
  if (newEnd <= now) throw new Error('Pick a date after today.');

  const onTrial =
    sub.status === 'trialing' ||
    (sub.trialEndsAt !== null &&
      (sub.status === 'expired' || sub.status === 'past_due'));

  if (!onTrial) return { status: 'active', currentPeriodEnd: newEnd };

  const lastMoment = endOfTrialDay(newEnd);
  return {
    status: 'trialing',
    trialEndsAt: lastMoment,
    currentPeriodEnd: lastMoment,
  };
}

/** One second before midnight in Lagos (UTC+1), so the date reads the same
 * in Nigeria, in the UK and in the support app, which shows UTC. */
function endOfTrialDay(day: Date): Date {
  return new Date(day.getTime() + 23 * 60 * 60 * 1000 - 1000);
}
