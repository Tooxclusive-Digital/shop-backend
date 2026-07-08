// Single source of truth for "is this company's subscription usable" —
// used by both SubscriptionGuard (blanket freeze) and PlanGuard (feature-tier gate).
const GRACE_PERIOD_MS = 8 * 24 * 60 * 60 * 1000;

export function isSubscriptionUsable(
  sub?: {
    status: string;
    currentPeriodEnd: Date | string | null;
  } | null,
): boolean {
  if (!sub) return false;

  if (['active', 'trialing'].includes(sub.status)) return true;

  if (!sub.currentPeriodEnd) return false;

  return (
    Date.now() - new Date(sub.currentPeriodEnd).getTime() <= GRACE_PERIOD_MS
  );
}
