import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { SubscriptionGuard } from '../subscription.guard';
import { isSubscriptionUsable } from 'src/domains/subscriptions/subscription-status.util';

/**
 * SubscriptionGuard is the blanket freeze applied globally to admin routes.
 * Its failure modes are commercial in both directions: too strict locks a
 * paying merchant out of their own store, too loose serves a lapsed one.
 */

const DAY = 24 * 60 * 60 * 1000;

const makeCtx = (request: any): ExecutionContext =>
  ({
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => 'handler',
    getClass: () => 'class',
  }) as unknown as ExecutionContext;

describe('SubscriptionGuard', () => {
  let reflector: { getAllAndOverride: jest.Mock };
  let subscriptions: { getWithPlan: jest.Mock };

  const build = () => {
    reflector = { getAllAndOverride: jest.fn().mockReturnValue(false) };
    subscriptions = { getWithPlan: jest.fn() };
    return new SubscriptionGuard(reflector as any, subscriptions as any);
  };

  const req = (companyId?: string) => ({
    user: companyId ? { companyId } : undefined,
  });

  it('allows an active subscription through', async () => {
    const guard = build();
    subscriptions.getWithPlan.mockResolvedValue({
      status: 'active',
      currentPeriodEnd: new Date(Date.now() + 10 * DAY),
    });
    await expect(guard.canActivate(makeCtx(req('company-a')))).resolves.toBe(
      true,
    );
  });

  it('blocks a suspended company with SUBSCRIPTION_SUSPENDED', async () => {
    const guard = build();
    subscriptions.getWithPlan.mockResolvedValue({
      status: 'past_due',
      currentPeriodEnd: new Date(Date.now() - 30 * DAY),
      trialEndsAt: null,
    });

    await expect(guard.canActivate(makeCtx(req('company-a')))).rejects.toThrow(
      ForbiddenException,
    );

    await guard.canActivate(makeCtx(req('company-a'))).catch((e) => {
      expect(e.getResponse()).toMatchObject({ code: 'SUBSCRIPTION_SUSPENDED' });
    });
  });

  it('blocks a company with no subscription record at all', async () => {
    const guard = build();
    subscriptions.getWithPlan.mockResolvedValue(null);
    await expect(guard.canActivate(makeCtx(req('company-a')))).rejects.toThrow(
      ForbiddenException,
    );
  });

  describe('escape hatches', () => {
    it('bypasses the check on @AllowSuspendedAccess routes', async () => {
      const guard = build();
      reflector.getAllAndOverride.mockReturnValue(true);

      await expect(guard.canActivate(makeCtx(req('company-a')))).resolves.toBe(
        true,
      );
      // A suspended merchant must still reach login/billing to pay.
      expect(subscriptions.getWithPlan).not.toHaveBeenCalled();
    });

    it('passes through when no authenticated user is on the request', async () => {
      const guard = build();
      await expect(guard.canActivate(makeCtx(req(undefined)))).resolves.toBe(
        true,
      );
      expect(subscriptions.getWithPlan).not.toHaveBeenCalled();
    });
  });

  it('scopes the subscription lookup to the requesting company', async () => {
    const guard = build();
    subscriptions.getWithPlan.mockResolvedValue({
      status: 'active',
      currentPeriodEnd: new Date(Date.now() + DAY),
    });

    await guard.canActivate(makeCtx(req('company-b')));
    expect(subscriptions.getWithPlan).toHaveBeenCalledWith('company-b');
  });
});

describe('isSubscriptionUsable', () => {
  it('treats active and trialing as usable', () => {
    expect(
      isSubscriptionUsable({ status: 'active', currentPeriodEnd: null }),
    ).toBe(true);
    expect(
      isSubscriptionUsable({ status: 'trialing', currentPeriodEnd: null }),
    ).toBe(true);
  });

  it('treats a missing subscription as unusable', () => {
    expect(isSubscriptionUsable(null)).toBe(false);
    expect(isSubscriptionUsable(undefined)).toBe(false);
  });

  describe('grace period for lapsed paid subscriptions', () => {
    it('allows a lapsed subscription inside the 8-day grace window', () => {
      expect(
        isSubscriptionUsable({
          status: 'past_due',
          currentPeriodEnd: new Date(Date.now() - 3 * DAY),
          trialEndsAt: null,
        }),
      ).toBe(true);
    });

    it('blocks once the grace window has passed', () => {
      expect(
        isSubscriptionUsable({
          status: 'past_due',
          currentPeriodEnd: new Date(Date.now() - 9 * DAY),
          trialEndsAt: null,
        }),
      ).toBe(false);
    });

    it('blocks when there is no period end to measure grace from', () => {
      expect(
        isSubscriptionUsable({ status: 'past_due', currentPeriodEnd: null }),
      ).toBe(false);
    });
  });

  describe('expired trials get no grace', () => {
    it('blocks an unconverted trial immediately, even within 8 days', () => {
      // trialEndsAt still set => never converted to paid => no payment to
      // catch up on, so the grace window must not apply.
      expect(
        isSubscriptionUsable({
          status: 'past_due',
          currentPeriodEnd: new Date(Date.now() - 1 * DAY),
          trialEndsAt: new Date(Date.now() - 1 * DAY),
        }),
      ).toBe(false);
    });
  });
});
