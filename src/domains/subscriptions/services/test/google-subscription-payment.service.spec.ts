import { BadRequestException, ConflictException } from '@nestjs/common';
import { GoogleSubscriptionPaymentService } from '../google-subscription-payment.service';

/**
 * confirmPurchase() is the entire Google purchase flow — Play Billing
 * already charged the user before this runs. The guards here decide
 * whether a purchase can be attached to this company at all, and make
 * sure nothing already paid for is cancelled unless the new plan lands.
 */

const purchase = (over: Partial<Record<string, unknown>> = {}) => ({
  purchaseToken: 'token-1',
  orderId: 'GPA.0000-0000-0000-00001',
  productId: 'com.app.sub.growth',
  basePlanId: 'monthly',
  subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
  acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
  expiryTime: null,
  ...over,
});

const plan = { id: 'plan-1', name: 'Growth', monthlyCredits: 500 };

const activePaystack = {
  billingProvider: 'paystack',
  status: 'active',
  paystackSubscriptionCode: 'SUB_123',
  paystackEmailToken: 'tok_abc',
};

describe('GoogleSubscriptionPaymentService', () => {
  let googleIap: {
    getPurchase: jest.Mock;
    mapProductIdToPlan: jest.Mock;
    acknowledgePurchase: jest.Mock;
  };
  let subscriptions: {
    getByCompany: jest.Mock;
    getByGooglePurchaseToken: jest.Mock;
    activate: jest.Mock;
    cancel: jest.Mock;
  };
  let billingPaystack: { disableSubscription: jest.Mock };
  let credits: { topUp: jest.Mock };
  let insertedRows: unknown[];
  let recordedRows: unknown[];
  let db: any;

  const build = () => {
    insertedRows = [{ id: 'invoice-1' }];
    recordedRows = [];
    googleIap = {
      getPurchase: jest.fn().mockResolvedValue(purchase()),
      mapProductIdToPlan: jest
        .fn()
        .mockResolvedValue({ plan, billingCycle: 'monthly' }),
      acknowledgePurchase: jest.fn().mockResolvedValue(undefined),
    };
    subscriptions = {
      getByCompany: jest.fn().mockResolvedValue(null),
      getByGooglePurchaseToken: jest.fn().mockResolvedValue(null),
      activate: jest.fn().mockResolvedValue(undefined),
      cancel: jest.fn().mockResolvedValue(undefined),
    };
    billingPaystack = {
      disableSubscription: jest.fn().mockResolvedValue({ success: true }),
    };
    credits = { topUp: jest.fn().mockResolvedValue(undefined) };

    let mode: 'insert' | 'select' = 'insert';
    const chain: any = {
      insert: jest.fn(() => ((mode = 'insert'), chain)),
      select: jest.fn(() => ((mode = 'select'), chain)),
      values: jest.fn(() => chain),
      onConflictDoNothing: jest.fn(() => chain),
      returning: jest.fn(() => chain),
      from: jest.fn(() => chain),
      where: jest.fn(() => chain),
      limit: jest.fn(() => chain),
      execute: jest.fn(() =>
        Promise.resolve(mode === 'select' ? recordedRows : insertedRows),
      ),
    };
    db = chain;

    return new GoogleSubscriptionPaymentService(
      db,
      googleIap as any,
      subscriptions as any,
      billingPaystack as any,
      credits as any,
    );
  };

  it('rejects a purchase that is no longer entitled', async () => {
    const svc = build();
    googleIap.getPurchase.mockResolvedValue(
      purchase({ subscriptionState: 'SUBSCRIPTION_STATE_EXPIRED' }),
    );

    await expect(svc.confirmPurchase('company-a', 'token-1')).rejects.toThrow(
      BadRequestException,
    );
    expect(subscriptions.activate).not.toHaveBeenCalled();
  });

  it("activates to Google's own end date", async () => {
    const svc = build();
    const expiryTime = new Date('2026-08-10T09:39:00.000Z');
    googleIap.getPurchase.mockResolvedValue(purchase({ expiryTime }));

    await svc.confirmPurchase('company-a', 'token-1');

    expect(subscriptions.activate.mock.calls[0][5]).toEqual({
      periodEnd: expiryTime,
    });
  });

  describe('ownership', () => {
    /**
     * The incident this guards against: a phone signed into company A
     * restored a Play subscription that belonged to company B. The
     * company's Paystack subscription was cancelled before the attach
     * failed, leaving it with nothing.
     */
    it('rejects a purchase already linked to another company, before any side effect', async () => {
      const svc = build();
      subscriptions.getByGooglePurchaseToken.mockResolvedValue({
        companyId: 'company-b',
      });
      subscriptions.getByCompany.mockResolvedValue(activePaystack);

      await expect(svc.confirmPurchase('company-a', 'token-1')).rejects.toThrow(
        ConflictException,
      );
      expect(db.insert).not.toHaveBeenCalled();
      expect(subscriptions.activate).not.toHaveBeenCalled();
      expect(subscriptions.cancel).not.toHaveBeenCalled();
      expect(billingPaystack.disableSubscription).not.toHaveBeenCalled();
      expect(googleIap.acknowledgePurchase).not.toHaveBeenCalled();
    });

    it('allows a re-confirm by the company that already owns the purchase', async () => {
      const svc = build();
      subscriptions.getByGooglePurchaseToken.mockResolvedValue({
        companyId: 'company-a',
      });

      await svc.confirmPurchase('company-a', 'token-1');
      expect(subscriptions.activate).toHaveBeenCalled();
    });

    it('rejects when the order was recorded by another company whose activation never finished', async () => {
      const svc = build();
      insertedRows = [];
      recordedRows = [{ companyId: 'company-b' }];

      await expect(svc.confirmPurchase('company-a', 'token-1')).rejects.toThrow(
        ConflictException,
      );
      expect(subscriptions.activate).not.toHaveBeenCalled();
      expect(credits.topUp).not.toHaveBeenCalled();
    });
  });

  describe('cross-rail switch-over', () => {
    it('activates on Google, then cancels the Paystack subscription', async () => {
      const svc = build();
      subscriptions.getByCompany.mockResolvedValue(activePaystack);

      await svc.confirmPurchase('company-a', 'token-1');

      expect(billingPaystack.disableSubscription).toHaveBeenCalledWith(
        'SUB_123',
        'tok_abc',
      );
      expect(
        billingPaystack.disableSubscription.mock.invocationCallOrder[0],
      ).toBeGreaterThan(subscriptions.activate.mock.invocationCallOrder[0]);
      // activate() overwrites the row, so marking it cancelled would
      // cancel the Google subscription just activated.
      expect(subscriptions.cancel).not.toHaveBeenCalled();
    });

    it('leaves the Paystack subscription untouched when activation fails', async () => {
      const svc = build();
      subscriptions.getByCompany.mockResolvedValue(activePaystack);
      subscriptions.activate.mockRejectedValue(new Error('db down'));

      await expect(svc.confirmPurchase('company-a', 'token-1')).rejects.toThrow(
        'db down',
      );
      expect(billingPaystack.disableSubscription).not.toHaveBeenCalled();
      expect(subscriptions.cancel).not.toHaveBeenCalled();
    });

    it('still activates when the Paystack cancel call fails', async () => {
      const svc = build();
      subscriptions.getByCompany.mockResolvedValue(activePaystack);
      billingPaystack.disableSubscription.mockRejectedValue(
        new Error('Paystack API down'),
      );

      await expect(
        svc.confirmPurchase('company-a', 'token-1'),
      ).resolves.toBeUndefined();
      expect(subscriptions.activate).toHaveBeenCalled();
    });

    it('skips the Paystack API call when there is no subscription code', async () => {
      const svc = build();
      subscriptions.getByCompany.mockResolvedValue({
        ...activePaystack,
        paystackSubscriptionCode: null,
        paystackEmailToken: null,
      });

      await svc.confirmPurchase('company-a', 'token-1');
      expect(billingPaystack.disableSubscription).not.toHaveBeenCalled();
      expect(subscriptions.activate).toHaveBeenCalled();
    });
  });

  describe('activation', () => {
    it('activates with the purchase token and order, grants credits, and acknowledges', async () => {
      const svc = build();
      await svc.confirmPurchase('company-a', 'token-1');

      expect(subscriptions.activate).toHaveBeenCalledWith(
        'company-a',
        'plan-1',
        'monthly',
        'google',
        {
          googlePurchaseToken: 'token-1',
          googleOrderId: 'GPA.0000-0000-0000-00001',
        },
        { periodEnd: null },
      );
      expect(credits.topUp).toHaveBeenCalledWith(
        'company-a',
        500,
        'email',
        'Plan credits — Growth',
      );
      expect(googleIap.acknowledgePurchase).toHaveBeenCalledWith(
        'token-1',
        'com.app.sub.growth',
      );
    });

    it('skips side effects when this order is already active for the company', async () => {
      const svc = build();
      insertedRows = [];
      recordedRows = [{ companyId: 'company-a' }];
      subscriptions.getByCompany.mockResolvedValue({
        status: 'active',
        googleOrderId: 'GPA.0000-0000-0000-00001',
      });

      await svc.confirmPurchase('company-a', 'token-1');
      expect(subscriptions.activate).not.toHaveBeenCalled();
      expect(credits.topUp).not.toHaveBeenCalled();
    });
  });
});
