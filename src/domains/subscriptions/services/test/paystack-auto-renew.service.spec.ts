import { Logger } from '@nestjs/common';
import { of } from 'rxjs';
import {
  isSubscriptionCharge,
  PaystackAutoRenewService,
} from '../paystack-auto-renew.service';
import {
  BillingPaystackService,
  PaystackBillingError,
} from '../billing-paystack.service';

const periodEnd = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000);
const nextCharge = new Date(periodEnd.getTime() + 30 * 24 * 60 * 60 * 1000);

const starter = {
  id: 'plan-starter',
  name: 'Starter',
  monthlyPriceNGN: 7140,
  quarterlyPriceNGN: 20000,
  semiannualPriceNGN: 38500,
  annualPriceNGN: 71400,
  monthlyCredits: 200,
};
const growth = { ...starter, id: 'plan-growth', name: 'Growth' };

const row = (overrides: Record<string, any> = {}) => ({
  id: 'sub-row-1',
  companyId: 'company-1',
  planId: starter.id,
  billingCycle: 'monthly',
  billingProvider: 'paystack',
  status: 'active',
  currentPeriodEnd: periodEnd,
  paystackCustomerCode: 'CUS_1',
  paystackSubscriptionCode: null,
  paystackEmailToken: null,
  paystackAuthorizationCode: null,
  ...overrides,
});

const card = {
  authorization_code: 'AUTH_new',
  reusable: true,
  channel: 'card',
};

describe('PaystackAutoRenewService', () => {
  let paystack: Record<string, jest.Mock>;
  let subscriptions: Record<string, jest.Mock>;
  let plans: Record<string, jest.Mock>;
  let credits: { topUp: jest.Mock };
  let config: Record<string, string>;
  let recipients: { forCompany: jest.Mock };
  let notifications: { sendPastDue: jest.Mock };
  let insertReturning: jest.Mock;
  let selectRows: any[];
  let db: any;
  let errors: jest.SpyInstance;
  let service: PaystackAutoRenewService;

  beforeEach(() => {
    paystack = {
      fetchPlan: jest.fn().mockResolvedValue({
        amountKobo: 714000,
        currency: 'NGN',
        interval: 'monthly',
      }),
      createSubscription: jest.fn().mockResolvedValue({
        subscriptionCode: 'SUB_new',
        emailToken: 'tok_new',
        nextPaymentDate: periodEnd,
      }),
      disableSubscription: jest.fn().mockResolvedValue(undefined),
      fetchSubscription: jest
        .fn()
        .mockResolvedValue({ nextPaymentDate: nextCharge, status: 'active' }),
      verifyTransaction: jest.fn(),
      listTransactions: jest.fn().mockResolvedValue([]),
      generateManageLink: jest.fn(),
    };
    subscriptions = {
      getByCompany: jest.fn().mockResolvedValue(row()),
      getByCompanyOrThrow: jest.fn().mockResolvedValue(row()),
      getByPaystackSubscriptionCode: jest.fn().mockResolvedValue(null),
      getAutoRenewingByPaystackCustomer: jest.fn().mockResolvedValue(null),
      setPaystackSubscription: jest.fn(),
      clearPaystackSubscription: jest.fn(),
      renew: jest.fn(),
      markPastDue: jest.fn(),
    };
    plans = {
      getById: jest.fn().mockResolvedValue(starter),
      paystackPlanCodeFor: jest.fn((_plan, cycle) =>
        cycle === 'monthly' ? 'PLN_starter_m' : null,
      ),
      getByPaystackPlanCode: jest.fn(async (code: string) =>
        code === 'PLN_starter_m'
          ? { plan: starter, billingCycle: 'monthly' }
          : code === 'PLN_growth_m'
            ? { plan: growth, billingCycle: 'monthly' }
            : null,
      ),
    };
    credits = { topUp: jest.fn() };
    config = { PAYSTACK_AUTO_RENEW_ENABLED: 'true' };
    recipients = {
      forCompany: jest.fn().mockResolvedValue([
        {
          email: 'amaka@ivorylane.test',
          firstName: 'Amaka',
          lastName: 'Okoye',
          companyName: 'Ivory Lane',
        },
      ]),
    };
    notifications = { sendPastDue: jest.fn() };

    insertReturning = jest.fn().mockResolvedValue([{ id: 'invoice-1' }]);
    selectRows = [];
    db = {
      insert: jest.fn(() => db),
      values: jest.fn(() => db),
      onConflictDoNothing: jest.fn(() => db),
      returning: jest.fn(() => ({ execute: insertReturning })),
      select: jest.fn(() => db),
      from: jest.fn(() => db),
      where: jest.fn(() => ({ execute: async () => selectRows })),
    };

    errors = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();

    service = new PaystackAutoRenewService(
      db,
      paystack as any,
      subscriptions as any,
      plans as any,
      credits as any,
      { get: (key: string) => config[key] } as any,
      recipients as any,
      notifications as any,
    );
  });

  afterEach(() => jest.restoreAllMocks());

  const alerted = (text: string) =>
    errors.mock.calls.some(
      ([message]) =>
        String(message).includes('[ALERT]') && String(message).includes(text),
    );

  const setUp = (
    overrides: Partial<{
      card: any;
      consent: boolean;
      customerCode: string;
    }> = {},
    previous: any = null,
  ) =>
    service.afterCheckoutPayment('company-1', previous, {
      card,
      customerCode: 'CUS_1',
      consent: true,
      ...overrides,
    });

  describe('setting up after a card payment', () => {
    it('subscribes from the period end and stores the references', async () => {
      await setUp();

      expect(paystack.createSubscription).toHaveBeenCalledWith({
        customerCode: 'CUS_1',
        planCode: 'PLN_starter_m',
        authorizationCode: 'AUTH_new',
        startDate: periodEnd,
      });
      expect(subscriptions.setPaystackSubscription).toHaveBeenCalledWith(
        'company-1',
        {
          subscriptionCode: 'SUB_new',
          emailToken: 'tok_new',
          authorizationCode: 'AUTH_new',
        },
      );
    });

    it.each([
      ['auto-renew was not chosen', () => setUp({ consent: false })],
      [
        'the kill switch is off',
        () => {
          config = {};
          return setUp();
        },
      ],
      [
        'the card cannot be charged again',
        () => setUp({ card: { ...card, reusable: false } }),
      ],
      [
        'it was paid by bank transfer',
        () => setUp({ card: { ...card, channel: 'bank_transfer' } }),
      ],
      ['there is no card', () => setUp({ card: null })],
    ])('creates nothing when %s', async (_why, run) => {
      await run();
      expect(paystack.createSubscription).not.toHaveBeenCalled();
      expect(subscriptions.setPaystackSubscription).not.toHaveBeenCalled();
    });

    it('turns on for a company named in the canary list', async () => {
      config = { PAYSTACK_AUTO_RENEW_COMPANY_IDS: 'other, company-1' };
      await setUp();
      expect(paystack.createSubscription).toHaveBeenCalled();
    });

    it.each(['Free', 'Enterprise'])('creates nothing on %s', async (name) => {
      plans.getById.mockResolvedValue({ ...starter, name });
      await setUp();
      expect(paystack.createSubscription).not.toHaveBeenCalled();
    });

    it('creates nothing, and alerts, for a cycle with no Paystack plan', async () => {
      subscriptions.getByCompany.mockResolvedValue(
        row({ billingCycle: 'quarterly' }),
      );
      await setUp();
      expect(paystack.createSubscription).not.toHaveBeenCalled();
      expect(alerted('no Paystack plan')).toBe(true);
    });

    it("creates nothing, and alerts, when Paystack's plan price has drifted", async () => {
      paystack.fetchPlan.mockResolvedValue({
        amountKobo: 2500000,
        currency: 'NGN',
        interval: 'monthly',
      });
      await setUp();
      expect(paystack.createSubscription).not.toHaveBeenCalled();
      expect(alerted('charges 2500000 kobo')).toBe(true);
    });

    it('creates nothing when the period has already ended', async () => {
      subscriptions.getByCompany.mockResolvedValue(
        row({ currentPeriodEnd: new Date(Date.now() - 1000) }),
      );
      await setUp();
      expect(paystack.createSubscription).not.toHaveBeenCalled();
    });

    it("still resolves when Paystack refuses, and alerts with Paystack's code", async () => {
      paystack.createSubscription.mockRejectedValue(
        new PaystackBillingError('already in place', 'duplicate_subscription'),
      );
      await expect(setUp()).resolves.toBeUndefined();
      expect(subscriptions.setPaystackSubscription).not.toHaveBeenCalled();
      expect(alerted('duplicate_subscription')).toBe(true);
    });

    it('turns the old subscription off before creating the new one', async () => {
      await setUp(
        {},
        { paystackSubscriptionCode: 'SUB_old', paystackEmailToken: 'tok_old' },
      );

      expect(paystack.disableSubscription).toHaveBeenCalledWith(
        'SUB_old',
        'tok_old',
      );
      expect(
        paystack.disableSubscription.mock.invocationCallOrder[0],
      ).toBeLessThan(paystack.createSubscription.mock.invocationCallOrder[0]);
      expect(subscriptions.clearPaystackSubscription).toHaveBeenCalledWith(
        'company-1',
        'SUB_old',
      );
    });

    it('turns the old one off even when the new payment has no auto-renew', async () => {
      await setUp(
        { consent: false },
        { paystackSubscriptionCode: 'SUB_old', paystackEmailToken: 'tok_old' },
      );
      expect(paystack.disableSubscription).toHaveBeenCalled();
      expect(paystack.createSubscription).not.toHaveBeenCalled();
    });

    it("keeps tracking the old one, and starts no second, if it can't be stopped", async () => {
      paystack.disableSubscription.mockRejectedValue(
        new PaystackBillingError('still charged', 'disable_not_applied'),
      );
      await setUp(
        {},
        {
          paystackSubscriptionCode: 'SUB_old',
          paystackEmailToken: 'tok_old',
          paystackAuthorizationCode: 'AUTH_old',
        },
      );

      expect(paystack.createSubscription).not.toHaveBeenCalled();
      expect(subscriptions.setPaystackSubscription).toHaveBeenCalledWith(
        'company-1',
        {
          subscriptionCode: 'SUB_old',
          emailToken: 'tok_old',
          authorizationCode: 'AUTH_old',
        },
      );
      expect(alerted("couldn't stop SUB_old")).toBe(true);
    });
  });

  describe('disableForCompany', () => {
    it('does nothing for a company without auto-renew', async () => {
      await expect(
        service.disableForCompany('company-1', 'cancelled'),
      ).resolves.toBe(true);
      expect(paystack.disableSubscription).not.toHaveBeenCalled();
    });

    it('stops Paystack and clears the code', async () => {
      subscriptions.getByCompany.mockResolvedValue(
        row({ paystackSubscriptionCode: 'SUB_1', paystackEmailToken: 'tok_1' }),
      );
      await expect(
        service.disableForCompany('company-1', 'cancelled'),
      ).resolves.toBe(true);
      expect(subscriptions.clearPaystackSubscription).toHaveBeenCalledWith(
        'company-1',
        'SUB_1',
      );
    });

    it('keeps the code, and alerts, when Paystack would still charge', async () => {
      subscriptions.getByCompany.mockResolvedValue(
        row({ paystackSubscriptionCode: 'SUB_1', paystackEmailToken: 'tok_1' }),
      );
      paystack.disableSubscription.mockRejectedValue(new Error('down'));
      await expect(
        service.disableForCompany('company-1', 'expired'),
      ).resolves.toBe(false);
      expect(subscriptions.clearPaystackSubscription).not.toHaveBeenCalled();
      expect(alerted('may still charge')).toBe(true);
    });
  });

  describe('recordRenewal', () => {
    const renewing = row({ paystackSubscriptionCode: 'SUB_1' });
    const renewal = (overrides: Record<string, any> = {}) => ({
      reference: 'ref_renewal_1',
      amountKobo: 714000,
      currency: 'NGN',
      planCode: 'PLN_starter_m',
      paidAt: new Date(),
      ...overrides,
    });

    it("renews to Paystack's next payment date and tops up credits", async () => {
      await expect(
        service.recordRenewal(renewing as any, renewal()),
      ).resolves.toBe('recorded');

      expect(db.values).toHaveBeenCalledWith(
        expect.objectContaining({
          paystackReference: 'ref_renewal_1',
          amountNGN: 7140,
          subscriptionId: 'sub-row-1',
          status: 'paid',
        }),
      );
      expect(subscriptions.renew).toHaveBeenCalledWith('company-1', {
        periodEnd: nextCharge,
      });
      expect(credits.topUp).toHaveBeenCalledWith(
        'company-1',
        200,
        'email',
        expect.any(String),
      );
    });

    it('does nothing the second time it sees the same charge', async () => {
      insertReturning.mockResolvedValue([]);
      await expect(
        service.recordRenewal(renewing as any, renewal()),
      ).resolves.toBe('duplicate');
      expect(subscriptions.renew).not.toHaveBeenCalled();
      expect(credits.topUp).not.toHaveBeenCalled();
    });

    it("refuses a charge for a plan the company isn't on", async () => {
      await expect(
        service.recordRenewal(
          renewing as any,
          renewal({ planCode: 'PLN_growth_m' }),
        ),
      ).resolves.toBe('stray');
      expect(db.insert).not.toHaveBeenCalled();
      expect(alerted('refund by hand')).toBe(true);
    });

    it('records a wrong amount, since money moved, and alerts', async () => {
      await expect(
        service.recordRenewal(
          renewing as any,
          renewal({ amountKobo: 1500000 }),
        ),
      ).resolves.toBe('recorded');
      expect(alerted('charged 1500000 kobo')).toBe(true);
    });
  });

  describe('the daily sweep', () => {
    it('records only charges made by the subscription', async () => {
      selectRows = [row({ paystackSubscriptionCode: 'SUB_1' })];
      paystack.listTransactions.mockResolvedValue([
        {
          reference: 'SUB-CHECKOUT',
          metadata: { type: 'subscription_payment' },
        },
        {
          reference: 'T_cardcheck',
          metadata: { referrer: 'https://paystack.com/manage/subscriptions/x' },
        },
        { reference: 'ref_renewal', metadata: { invoice_action: 'create' } },
      ]);
      paystack.verifyTransaction.mockResolvedValue({
        verified: true,
        reference: 'ref_renewal',
        currency: 'NGN',
        paidAt: new Date().toISOString(),
        raw: { amount: 714000, plan: 'PLN_starter_m' },
      });

      await service.reconcileDue();

      expect(paystack.listTransactions).toHaveBeenCalledWith(
        expect.objectContaining({ customerCode: 'CUS_1', status: 'success' }),
      );
      expect(paystack.verifyTransaction).toHaveBeenCalledTimes(1);
      expect(paystack.verifyTransaction).toHaveBeenCalledWith('ref_renewal');
      expect(subscriptions.renew).toHaveBeenCalledTimes(1);
    });
  });

  describe('webhook events', () => {
    it("alerts, and keeps auto-renew on, when not_renew says it's still active", async () => {
      subscriptions.getByPaystackSubscriptionCode.mockResolvedValue(
        row({ paystackSubscriptionCode: 'SUB_1' }),
      );
      await service.onNotRenew({
        subscription_code: 'SUB_1',
        status: 'active',
      });
      expect(subscriptions.clearPaystackSubscription).not.toHaveBeenCalled();
      expect(alerted('still active')).toBe(true);
    });

    it("turns auto-renew off when it's turned off on Paystack's page", async () => {
      subscriptions.getByPaystackSubscriptionCode.mockResolvedValue(
        row({ paystackSubscriptionCode: 'SUB_1' }),
      );
      await service.onNotRenew({
        subscription_code: 'SUB_1',
        status: 'non-renewing',
      });
      expect(subscriptions.clearPaystackSubscription).toHaveBeenCalledWith(
        'company-1',
        'SUB_1',
      );
    });

    it('marks an active company past due when its renewal fails, once', async () => {
      subscriptions.getByPaystackSubscriptionCode
        .mockResolvedValueOnce(row())
        .mockResolvedValueOnce(row({ status: 'past_due' }));
      const failed = { subscription: { subscription_code: 'SUB_1' } };

      await service.onPaymentFailed(failed);
      await service.onPaymentFailed(failed);

      expect(subscriptions.markPastDue).toHaveBeenCalledTimes(1);
      expect(notifications.sendPastDue).toHaveBeenCalledTimes(1);
      expect(notifications.sendPastDue).toHaveBeenCalledWith(
        expect.objectContaining({
          email: 'amaka@ivorylane.test',
          planName: 'Starter',
          cardDeclined: true,
          daysUntilExpiry: 9,
        }),
      );
    });

    it('alerts on a subscription charge from a customer with no auto-renew', async () => {
      await service.onSubscriptionCharge({
        reference: 'ref_x',
        customer: { customer_code: 'CUS_unknown' },
      });
      expect(paystack.verifyTransaction).not.toHaveBeenCalled();
      expect(alerted('refund by hand')).toBe(true);
    });
  });

  it.each([
    [{ invoice_action: 'create' }, true],
    [{ invoice_action: 'update' }, true],
    ['{"invoice_action":"create"}', true],
    [{ type: 'subscription_payment' }, false],
    [{ attemptId: 'x' }, false],
    [null, false],
  ])('isSubscriptionCharge(%j) is %s', (metadata, expected) => {
    expect(isSubscriptionCharge(metadata)).toBe(expected);
  });
});

describe('BillingPaystackService.disableSubscription', () => {
  // Paystack sometimes acknowledges a disable without applying it, so the
  // subscription is read back before it counts as stopped.
  const build = (statuses: string[]) => {
    const post = jest.fn(() =>
      of({
        data: { status: true, message: 'Subscription disabled successfully' },
      }),
    );
    const get = jest.fn(() =>
      of({
        data: { status: true, data: { status: statuses.shift() ?? 'active' } },
      }),
    );
    const service = new BillingPaystackService(
      { post, get } as any,
      { get: () => 'sk_test_x' } as any,
    );
    jest.spyOn(service as any, 'wait').mockResolvedValue(undefined);
    return { service, post };
  };

  it('returns once Paystack reads non-renewing', async () => {
    const { service, post } = build(['active', 'non-renewing']);
    await expect(service.disableSubscription('SUB_1', 'tok')).resolves.toBe(
      undefined,
    );
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('disables again when the first one did not take', async () => {
    const { service, post } = build([
      'active',
      'active',
      'active',
      'cancelled',
    ]);
    await service.disableSubscription('SUB_1', 'tok');
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('throws disable_not_applied when it stays active', async () => {
    const { service } = build([]);
    await expect(
      service.disableSubscription('SUB_1', 'tok'),
    ).rejects.toMatchObject({ paystackCode: 'disable_not_applied' });
  });
});
