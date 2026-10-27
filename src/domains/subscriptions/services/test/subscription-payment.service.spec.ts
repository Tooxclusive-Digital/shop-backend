import { BadRequestException } from '@nestjs/common';
import { SubscriptionPaymentService } from '../subscription-payment.service';
import { SubscriptionWebhookService } from '../subscription-webhook.service';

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

const autoRenew = {
  afterCheckoutPayment: jest.fn(),
  onCreated: jest.fn(),
  onPaymentFailed: jest.fn(),
  onDisabled: jest.fn(),
  onNotRenew: jest.fn(),
  onInvoicePaid: jest.fn(),
  onSubscriptionCharge: jest.fn(),
};

beforeEach(() => jest.clearAllMocks());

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
      autoRenew as any,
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

// Billing and every split storefront share one Paystack account, so any
// shopper's charge verifies here too, carrying whatever metadata it was given.
describe('SubscriptionPaymentService — which charges can buy a plan', () => {
  const planMeta = {
    type: 'subscription_payment',
    companyId: 'company-1',
    planId: plan.id,
    planName: plan.name,
    billingCycle: 'monthly',
  };

  // Paystack's transaction object, as /transaction/verify and charge.success carry it.
  const charge = (overrides: Record<string, any> = {}) => ({
    status: 'success',
    reference: 'SUB-TESTREF00001',
    amount: 15000 * 100,
    currency: 'NGN',
    subaccount: {},
    customer: { customer_code: 'CUS_1' },
    metadata: planMeta,
    ...overrides,
  });

  // Same mapping as BillingPaystackService.verifyTransaction.
  const verified = (data: ReturnType<typeof charge>) => ({
    verified: data.status === 'success',
    reference: data.reference,
    status: data.status,
    amountNGN: data.amount / 100,
    currency: data.currency,
    customer: data.customer,
    metadata: data.metadata,
    raw: data,
  });

  let db: any;
  let plans: { getById: jest.Mock };
  let subscriptions: { activate: jest.Mock; getByCompany: jest.Mock };
  let credits: { topUp: jest.Mock };
  let verifyTransaction: jest.Mock;
  let service: SubscriptionPaymentService;

  beforeEach(() => {
    db = {
      insert: jest.fn(() => db),
      values: jest.fn(() => db),
      onConflictDoNothing: jest.fn(() => db),
      returning: jest.fn(() => db),
      execute: jest.fn().mockResolvedValue([{ id: 'invoice-1' }]),
    };
    plans = { getById: jest.fn().mockResolvedValue(plan) };
    subscriptions = {
      activate: jest.fn(),
      getByCompany: jest.fn().mockResolvedValue(null),
    };
    credits = { topUp: jest.fn() };
    verifyTransaction = jest.fn();

    service = new SubscriptionPaymentService(
      db,
      { verifyTransaction } as any,
      subscriptions as any,
      plans as any,
      credits as any,
      { logAction: jest.fn() } as any,
      autoRenew as any,
    );
  });

  const confirmByVerify = (data: ReturnType<typeof charge>) => {
    verifyTransaction.mockResolvedValue(verified(data));
    return service.verifyAndConfirm('company-1', data.reference);
  };

  const expectRefused = async (attempt: Promise<unknown>) => {
    await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
    await expect(attempt).rejects.toThrow(
      'This payment cannot be used for a subscription.',
    );
    expect(db.insert).not.toHaveBeenCalled();
    expect(subscriptions.activate).not.toHaveBeenCalled();
    expect(credits.topUp).not.toHaveBeenCalled();
  };

  it('activates the plan for a full-price naira charge paid to SalesCenta', async () => {
    await confirmByVerify(charge());

    expect(subscriptions.activate).toHaveBeenCalledWith(
      'company-1',
      plan.id,
      'monthly',
      'paystack',
      { paystackCustomerCode: 'CUS_1' },
    );
    expect(credits.topUp).toHaveBeenCalledWith(
      'company-1',
      500,
      'email',
      'Plan credits — Growth',
    );
  });

  it.each([
    [
      'a storefront sale paid to a merchant subaccount',
      { subaccount: { subaccount_code: 'ACCT_merchant' } },
    ],
    ['₦100 against the Growth price', { amount: 100 * 100 }],
    [
      'the monthly price claiming the annual cycle',
      { metadata: { ...planMeta, billingCycle: 'annual' } },
    ],
    ['a charge in another currency', { currency: 'USD' }],
    [
      'a charge another company started',
      { metadata: { ...planMeta, companyId: 'company-2' } },
    ],
  ])('refuses %s', async (_label, overrides) => {
    await expectRefused(confirmByVerify(charge(overrides)));
  });

  it.each(['Enterprise', 'Free'])(
    'refuses %s whatever was paid',
    async (name) => {
      plans.getById.mockResolvedValue({ ...plan, name });

      await expectRefused(
        confirmByVerify(charge({ amount: 10_000_000 * 100 })),
      );
    },
  );

  describe('by webhook', () => {
    const webhook = () =>
      new SubscriptionWebhookService(
        { confirm: jest.fn() } as any,
        subscriptions as any,
        credits as any,
        plans as any,
        {} as any,
        service,
        autoRenew as any,
      );

    it('refuses a storefront sale dressed up as a plan payment', async () => {
      await expectRefused(
        webhook().handleEvent({
          event: 'charge.success',
          data: charge({ subaccount: { subaccount_code: 'ACCT_merchant' } }),
        }),
      );
    });

    it('activates a genuine plan payment', async () => {
      await webhook().handleEvent({
        event: 'charge.success',
        data: charge(),
      });

      expect(subscriptions.activate).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['subscription.create', 'onCreated'],
      ['invoice.payment_failed', 'onPaymentFailed'],
      ['subscription.disable', 'onDisabled'],
      ['subscription.not_renew', 'onNotRenew'],
    ] as const)(
      'hands %s to auto-renew, without activating a plan or adding credits',
      async (event, handler) => {
        // Metadata naming a company and plan is ignored: Paystack's
        // subscription events never carry ours, so anything there was made
        // up by whoever sent it.
        await webhook().handleEvent({
          event,
          data: { metadata: planMeta, subscription_code: 'SUB_x' },
        });

        expect(autoRenew[handler]).toHaveBeenCalledTimes(1);
        expect(subscriptions.activate).not.toHaveBeenCalled();
        expect(credits.topUp).not.toHaveBeenCalled();
      },
    );

    it('passes the card and the auto-renew choice on to setup', async () => {
      await webhook().handleEvent({
        event: 'charge.success',
        data: charge({
          metadata: { ...planMeta, autoRenew: true },
          authorization: {
            authorization_code: 'AUTH_1',
            reusable: true,
            channel: 'card',
          },
        }),
      });

      expect(subscriptions.activate).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.anything(),
        'paystack',
        expect.objectContaining({ paystackAuthorizationCode: 'AUTH_1' }),
      );
      expect(autoRenew.afterCheckoutPayment).toHaveBeenCalledWith(
        expect.anything(),
        null,
        expect.objectContaining({
          consent: true,
          card: expect.objectContaining({ authorization_code: 'AUTH_1' }),
        }),
      );
    });
  });
});
