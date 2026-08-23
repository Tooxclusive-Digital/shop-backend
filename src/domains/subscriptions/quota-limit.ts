import { ForbiddenException } from '@nestjs/common';

export type QuotaKey = 'maxTeamMembers' | 'maxStores';

// Single source of truth for the structured error a quota check throws —
// mirrors PlanGuard's PLAN_LIMIT shape (see plan.guard.ts) so the frontend
// can handle both with one pattern instead of two.
export function assertWithinQuota(args: {
  quota: QuotaKey;
  current: number;
  limit: number;
  currentPlan: string;
  message: string;
}): void {
  if (args.current < args.limit) return;

  throw new ForbiddenException({
    code: 'QUOTA_LIMIT',
    quota: args.quota,
    current: args.current,
    limit: args.limit,
    currentPlan: args.currentPlan,
    message: args.message,
  });
}
