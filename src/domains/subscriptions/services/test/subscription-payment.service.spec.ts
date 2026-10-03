import { BadRequestException } from '@nestjs/common';
import { SubscriptionPaymentService } from '../subscription-payment.service';

// nanoid ships ESM only, which Jest's CommonJS transform can't load.
jest.mock('nanoid', () => ({ nanoid: () => 'testref00001' }));

const plan = {
  id: 'plan-1',
  name: 'Growth',
  monthlyPriceNGN: 15000,
  quarterlyPriceNGN: 42000,
  semiannualPriceNGN: 80000,
  annualPriceNGN: 150000,
  monthlyCredits: 500,
};

const sub = (billingProvider: string, status: string) => ({
  companyId: 'company-1',
  planId: plan.id,
  billingCycle: 'monthly',
  billingProvider,
  status,
});

describe('SubscriptionPaymentService — app store double-billing guard', () => {
  let subscriptions: {
    getByCompany: jest.Mock;
    getByCompanyOrThrow: jest.Mock;
  };
  let billingPaystack: { initializeTransaction: jest.Mock };
  let service: SubscriptionPaymentService;

  beforeEach(() => {
    const db: any = {
      select: jest.fn(() => db),
      from: jest.fn(() => db),
      where: jest.fn(() => db),
      limit: jest.fn(() => db),
      execute: jest.fn().mockResolvedValue([plan]),
    };
    subscriptions = {
      getByCompany: jest.fn().mockResolvedValue(null),
      getByCompanyOrThrow: jest.fn(),
    };
    billingPaystack = {
      initializeTransaction: jest.fn().mockResolvedValue({
        data: { authorizationUrl: 'https://checkout', accessCode: 'ac_1' },
      }),
    };

    service = new SubscriptionPaymentService(
      db,
      billingPaystack as any,
      subscriptions as any,
      { getById: jest.fn().mockResolvedValue(plan) } as any,
      { topUp: jest.fn() } as any,
      { logAction: jest.fn() } as any,
    );
  });

  describe('initiate', () => {
    const initiate = () =>
      service.initiate('company-1', 'owner@shop.ng', plan.id, 'monthly');

    it.each([
      ['apple', 'active', 'the App Store'],
      ['apple', 'past_due', 'the App Store'],
      ['google', 'active', 'Google Play'],
      ['google', 'past_due', 'Google Play'],
    ])(
      'rejects a %s subscription that is %s, before any Paystack call',
      async (provider, status, store) => {
        subscriptions.getByCompany.mockResolvedValue(sub(provider, status));

        const attempt = initiate();
        await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
        await expect(attempt).rejects.toThrow(`billed through ${store}`);
        expect(billingPaystack.initializeTransaction).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['apple', 'expired'],
      ['apple', 'cancelled'],
      ['google', 'expired'],
      ['paystack', 'active'],
      ['paystack', 'trialing'],
    ])('allows a %s subscription that is %s', async (provider, status) => {
      subscriptions.getByCompany.mockResolvedValue(sub(provider, status));

      await initiate();

      expect(billingPaystack.initializeTransaction).toHaveBeenCalledTimes(1);
    });

    it('allows a company with no subscription row yet', async () => {
      await initiate();

      expect(billingPaystack.initializeTransaction).toHaveBeenCalledTimes(1);
    });
  });

  describe('initiateRenewal', () => {
    const renew = () => service.initiateRenewal('company-1', 'owner@shop.ng');

    it('rejects an active App Store subscription, before any Paystack call', async () => {
      subscriptions.getByCompanyOrThrow.mockResolvedValue(
        sub('apple', 'active'),
      );

      await expect(renew()).rejects.toThrow('billed through the App Store');
      expect(billingPaystack.initializeTransaction).not.toHaveBeenCalled();
    });

    it('rejects a past-due Google Play subscription', async () => {
      subscriptions.getByCompanyOrThrow.mockResolvedValue(
        sub('google', 'past_due'),
      );

      await expect(renew()).rejects.toThrow('billed through Google Play');
      expect(billingPaystack.initializeTransaction).not.toHaveBeenCalled();
    });

    it('still renews a past-due Paystack subscription', async () => {
      subscriptions.getByCompanyOrThrow.mockResolvedValue(
        sub('paystack', 'past_due'),
      );

      await renew();

      expect(billingPaystack.initializeTransaction).toHaveBeenCalledTimes(1);
    });
  });
});
