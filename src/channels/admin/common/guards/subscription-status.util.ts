// Single source of truth for "is this company's subscription usable" —
// used by both SubscriptionGuard (blanket freeze) and PlanGuard (feature-tier gate).
const GRACE_PERIOD_MS = 8 * 24 * 60 * 60 * 1000;

export function isSubscriptionUsable(
  sub?: {
    status: string;
    currentPeriodEnd: Date | string | null;
    // Only ever set while trialing — CompanySubscriptionsService.activate()
    // clears it to null on real activation. Used to tell "lapsed paid
    // subscription" (deserves a grace window before lockout) from
    // "trial ran out and was never converted" (no payment to catch up
    // on, so it should lock out immediately at trial end, not linger).
    trialEndsAt?: Date | string | null;
  } | null,
): boolean {
  if (!sub) return false;

  if (['active', 'trialing'].includes(sub.status)) return true;

  if (!sub.currentPeriodEnd) return false;

  if (sub.trialEndsAt) return false;

  return (
    Date.now() - new Date(sub.currentPeriodEnd).getTime() <= GRACE_PERIOD_MS
  );
}
