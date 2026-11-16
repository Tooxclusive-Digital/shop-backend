import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { PlanGuard } from '../plan.guard';
import { planHasFeature } from 'src/domains/subscriptions/plan-features.map';
import { ENTERPRISE_PLAN_NAME } from 'src/domains/subscriptions/plan-tier';

/** PlanGuard is the feature-tier gate — it decides paid entitlement. */

const DAY = 24 * 60 * 60 * 1000;

const makeCtx = (request: any): ExecutionContext =>
  ({
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => 'handler',
    getClass: () => 'class',
  }) as unknown as ExecutionContext;

describe('PlanGuard', () => {
  let reflector: { getAllAndOverride: jest.Mock };
  let subscriptions: { getWithPlan: jest.Mock };

  const build = (feature?: string) => {
    reflector = { getAllAndOverride: jest.fn().mockReturnValue(feature) };
    subscriptions = { getWithPlan: jest.fn() };
    return new PlanGuard(reflector as any, subscriptions as any);
  };

  const activeOn = (planName: string) => ({
    status: 'active',
    currentPeriodEnd: new Date(Date.now() + 10 * DAY),
    plan: { name: planName },
  });

  const req = (companyId?: string) => ({
    user: companyId ? { companyId } : undefined,
  });

  it('passes through when the route requires no feature', async () => {
    const guard = build(undefined);
    await expect(guard.canActivate(makeCtx(req('company-a')))).resolves.toBe(
      true,
    );
    expect(subscriptions.getWithPlan).not.toHaveBeenCalled();
  });

  it('rejects when the request carries no company context', async () => {
    const guard = build('bundles');
    await expect(guard.canActivate(makeCtx(req(undefined)))).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('allows a plan that includes the feature', async () => {
    const guard = build('bundles');
    subscriptions.getWithPlan.mockResolvedValue(activeOn('Growth'));
    await expect(guard.canActivate(makeCtx(req('company-a')))).resolves.toBe(
      true,
    );
  });

  it('blocks a plan below the feature minimum with PLAN_LIMIT', async () => {
    const guard = build('dispatch'); // Enterprise-only
    subscriptions.getWithPlan.mockResolvedValue(activeOn('Pro'));

    await guard.canActivate(makeCtx(req('company-a'))).catch((e) => {
      expect(e).toBeInstanceOf(ForbiddenException);
      expect(e.getResponse()).toMatchObject({
        code: 'PLAN_LIMIT',
        feature: 'dispatch',
        currentPlan: 'Pro',
        requiredPlan: ENTERPRISE_PLAN_NAME,
      });
    });
    expect.assertions(2);
  });

  it('blocks with SUBSCRIPTION_INACTIVE when the subscription is unusable', async () => {
    const guard = build('bundles');
    subscriptions.getWithPlan.mockResolvedValue({
      status: 'past_due',
      currentPeriodEnd: new Date(Date.now() - 30 * DAY),
      trialEndsAt: null,
      plan: { name: 'Growth' },
    });

    await guard.canActivate(makeCtx(req('company-a'))).catch((e) => {
      expect(e.getResponse()).toMatchObject({ code: 'SUBSCRIPTION_INACTIVE' });
    });
    expect.assertions(1);
  });

  it('grants every feature during trial regardless of plan tier', async () => {
    const guard = build('dispatch'); // Enterprise-only
    subscriptions.getWithPlan.mockResolvedValue({
      status: 'trialing',
      currentPeriodEnd: new Date(Date.now() + 5 * DAY),
      plan: { name: 'Free' },
    });
    await expect(guard.canActivate(makeCtx(req('company-a')))).resolves.toBe(
      true,
    );
  });

  it('scopes the subscription lookup to the requesting company', async () => {
    const guard = build('bundles');
    subscriptions.getWithPlan.mockResolvedValue(activeOn('Growth'));
    await guard.canActivate(makeCtx(req('company-b')));
    expect(subscriptions.getWithPlan).toHaveBeenCalledWith('company-b');
  });

  describe('assertFeature (imperative path for mixed routes)', () => {
    it('throws for a plan below the minimum', async () => {
      const guard = build(undefined);
      subscriptions.getWithPlan.mockResolvedValue(activeOn('Free'));
      await expect(
        guard.assertFeature('company-a', 'bundles' as any),
      ).rejects.toThrow(ForbiddenException);
    });

    it('resolves for a plan at or above the minimum', async () => {
      const guard = build(undefined);
      subscriptions.getWithPlan.mockResolvedValue(activeOn('Growth'));
      await expect(
        guard.assertFeature('company-a', 'bundles' as any),
      ).resolves.toBeUndefined();
    });
  });
});

describe('planHasFeature', () => {
  it('grants Enterprise everything', () => {
    expect(planHasFeature(ENTERPRISE_PLAN_NAME, 'dispatch' as any)).toBe(true);
    expect(planHasFeature(ENTERPRISE_PLAN_NAME, 'bundles' as any)).toBe(true);
  });

  it('reserves Enterprise-only features from self-serve tiers', () => {
    for (const plan of ['Free', 'Starter', 'Growth', 'Pro']) {
      expect(planHasFeature(plan, 'customDomain' as any)).toBe(false);
      expect(planHasFeature(plan, 'webhooks' as any)).toBe(false);
    }
  });

  it('gives Starter and above the self-serve feature set', () => {
    for (const plan of ['Starter', 'Growth', 'Pro']) {
      expect(planHasFeature(plan, 'bundles' as any)).toBe(true);
      expect(planHasFeature(plan, 'pos' as any)).toBe(true);
    }
  });

  it('denies Starter-tier features to Free', () => {
    expect(planHasFeature('Free', 'bundles' as any)).toBe(false);
  });

  it('treats an unrecognised plan name as the lowest rank', () => {
    expect(planHasFeature('Bogus', 'bundles' as any)).toBe(false);
  });
});
