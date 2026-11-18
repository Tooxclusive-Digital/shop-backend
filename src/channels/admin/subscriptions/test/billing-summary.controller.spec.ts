jest.mock('nanoid', () => ({ nanoid: () => 'id' }));

import { SubscriptionsController } from '../subscriptions.controller';
import type { User } from 'src/domains/iam/types/user.type';

/**
 * billing-summary: the whole summary with subscription.read, the
 * subscription alone without it. Staff used to get a 403, and the live POS
 * app checks the plan here at sign-in (2026-11-18).
 */
describe('SubscriptionsController.getBillingSummary', () => {
  const summary = {
    subscription: {
      id: 'sub-1',
      status: 'active',
      plan: { name: 'Enterprise' },
    },
    plans: [{ id: 'p1' }],
    topups: [{ id: 't1' }],
    invoices: [{ id: 'i1' }],
  };
  const billingSummary = { get: jest.fn().mockResolvedValue(summary) };
  const subscriptions = {
    getWithPlan: jest.fn().mockResolvedValue({
      id: 'sub-1',
      status: 'active',
      currentPeriodEnd: '2026-12-15T00:00:00.000Z',
      paystackAuthorizationCode: 'AUTH_secret',
      plan: { id: 'p1', name: 'Enterprise' },
    }),
  };
  const none = {} as any;
  const controller = new SubscriptionsController(
    none,
    none,
    none,
    subscriptions as any,
    none,
    none,
    none,
    billingSummary as any,
    none,
    none,
  );
  const person = (permissions: string[]) =>
    ({ id: 'u1', companyId: 'c1', permissions }) as unknown as User;

  beforeEach(() => jest.clearAllMocks());

  it('gives the whole summary to someone with subscription.read', async () => {
    await expect(
      controller.getBillingSummary(person(['subscription.read'])),
    ).resolves.toBe(summary);
    expect(subscriptions.getWithPlan).not.toHaveBeenCalled();
  });

  it('gives staff the subscription alone, with no billing history or card', async () => {
    const res = await controller.getBillingSummary(person(['orders.read']));
    expect(billingSummary.get).not.toHaveBeenCalled();
    expect(res).toEqual({
      subscription: {
        id: 'sub-1',
        status: 'active',
        currentPeriodEnd: '2026-12-15T00:00:00.000Z',
        plan: { id: 'p1', name: 'Enterprise' },
      },
      plans: [],
      topups: [],
      invoices: [],
    });
  });

  it('says there is no subscription when there is none', async () => {
    subscriptions.getWithPlan.mockResolvedValueOnce(null);
    const res = await controller.getBillingSummary(person([]));
    expect(res.subscription).toBeNull();
  });
});
