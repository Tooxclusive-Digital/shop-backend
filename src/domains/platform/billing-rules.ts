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

  return onTrial
    ? { status: 'trialing', trialEndsAt: newEnd, currentPeriodEnd: newEnd }
    : { status: 'active', currentPeriodEnd: newEnd };
}
