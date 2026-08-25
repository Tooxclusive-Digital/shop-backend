import { BadRequestException } from '@nestjs/common';
import { AppleSubscriptionPaymentService } from '../apple-subscription-payment.service';

/**
 * confirmPurchase() is the entire Apple purchase flow — StoreKit already
 * charged the user before this runs, so the only protections are the
 * verification step, the Paystack conflict guard, and the idempotency gate.
 * A bug here either double-grants credits or activates a plan nobody paid for.
 */

const txn = (over: Partial<Record<string, unknown>> = {}) => ({
  productId: 'com.app.plan.growth.monthly',
  originalTransactionId: 'orig-123',
  transactionId: 'txn-456',
  purchaseDate: 1_700_000_000_000,
  ...over,
});

const plan = { id: 'plan-1', name: 'Growth', monthlyCredits: 500 };

describe('AppleSubscriptionPaymentService', () => {
  let appleIap: { verifyTransaction: jest.Mock; mapProductIdToPlan: jest.Mock };
  let subscriptions: { getByCompany: jest.Mock; activate: jest.Mock };
  let credits: { topUp: jest.Mock };
  let insertedRows: unknown[];
  let db: any;

  const build = () => {
    insertedRows = [{ id: 'invoice-1' }];
    appleIap = {
      verifyTransaction: jest.fn().mockResolvedValue(txn()),
      mapProductIdToPlan: jest
        .fn()
        .mockResolvedValue({ plan, billingCycle: 'monthly' }),
    };
    subscriptions = {
      getByCompany: jest.fn().mockResolvedValue(null),
      activate: jest.fn().mockResolvedValue(undefined),
    };
    credits = { topUp: jest.fn().mockResolvedValue(undefined) };

    const chain: any = {
      insert: jest.fn(() => chain),
      values: jest.fn(() => chain),
      onConflictDoNothing: jest.fn(() => chain),
      returning: jest.fn(() => chain),
      execute: jest.fn(() => Promise.resolve(insertedRows)),
    };
    db = chain;

    return new AppleSubscriptionPaymentService(
      db,
      appleIap as any,
      subscriptions as any,
      credits as any,
    );
  };

  describe('verification', () => {
    it('verifies the JWS before touching any other state', async () => {
      const svc = build();
      await svc.confirmPurchase('company-a', 'signed-jws');
      expect(appleIap.verifyTransaction).toHaveBeenCalledWith('signed-jws');
    });

    it('propagates a verification failure without activating anything', async () => {
      const svc = build();
      appleIap.verifyTransaction.mockRejectedValue(new Error('bad signature'));

      await expect(
        svc.confirmPurchase('company-a', 'forged-jws'),
      ).rejects.toThrow('bad signature');
      expect(subscriptions.activate).not.toHaveBeenCalled();
      expect(credits.topUp).not.toHaveBeenCalled();
    });

    it.each(['productId', 'originalTransactionId', 'transactionId'])(
      'rejects a verified transaction missing %s',
      async (field) => {
        const svc = build();
        appleIap.verifyTransaction.mockResolvedValue(
          txn({ [field]: undefined }),
        );

        await expect(svc.confirmPurchase('company-a', 'jws')).rejects.toThrow(
          BadRequestException,
        );
        expect(subscriptions.activate).not.toHaveBeenCalled();
      },
    );
  });

  describe('conflict guard', () => {
    it.each(['trialing', 'active'])(
      'blocks when an active paystack subscription exists (%s)',
      async (status) => {
        const svc = build();
        subscriptions.getByCompany.mockResolvedValue({
          billingProvider: 'paystack',
          status,
        });

        await expect(svc.confirmPurchase('company-a', 'jws')).rejects.toThrow(
          BadRequestException,
        );
        expect(subscriptions.activate).not.toHaveBeenCalled();
      },
    );

    it('allows when the existing paystack subscription is not active', async () => {
      const svc = build();
      subscriptions.getByCompany.mockResolvedValue({
        billingProvider: 'paystack',
        status: 'expired',
      });

      await svc.confirmPurchase('company-a', 'jws');
      expect(subscriptions.activate).toHaveBeenCalled();
    });

    /**
     * An existing ACTIVE apple subscription is a legitimate re-confirm
     * (Restore Purchases, retried confirm) and must not be rejected —
     * the idempotency gate below decides whether side effects re-run.
     */
    it('does NOT block on an existing active apple subscription', async () => {
      const svc = build();
      subscriptions.getByCompany.mockResolvedValue({
        billingProvider: 'apple',
        status: 'active',
      });

      await expect(
        svc.confirmPurchase('company-a', 'jws'),
      ).resolves.toBeUndefined();
    });
  });

  describe('idempotency', () => {
    it('activates and grants credits when the invoice insert wins', async () => {
      const svc = build();
      await svc.confirmPurchase('company-a', 'jws');

      expect(subscriptions.activate).toHaveBeenCalledWith(
        'company-a',
        'plan-1',
        'monthly',
        'apple',
        {
          appleOriginalTransactionId: 'orig-123',
          appleTransactionId: 'txn-456',
        },
      );
      expect(credits.topUp).toHaveBeenCalledTimes(1);
      expect(credits.topUp).toHaveBeenCalledWith(
        'company-a',
        500,
        'email',
        'Plan credits — Growth',
      );
    });

    it('multiplies credits by the billing cycle length', async () => {
      const svc = build();
      appleIap.mapProductIdToPlan.mockResolvedValue({
        plan,
        billingCycle: 'annual',
      });

      await svc.confirmPurchase('company-a', 'jws');
      // 500 monthly credits x 12 months
      expect(credits.topUp).toHaveBeenCalledWith(
        'company-a',
        6000,
        'email',
        'Plan credits — Growth',
      );
    });

    /**
     * The critical double-charge guard: when the unique index on
     * appleTransactionId rejects the insert, no side effects may run.
     */
    it('skips activation and credits when the transaction was already confirmed', async () => {
      const svc = build();
      insertedRows = []; // onConflictDoNothing produced no row

      await expect(
        svc.confirmPurchase('company-a', 'jws'),
      ).resolves.toBeUndefined();

      expect(subscriptions.activate).not.toHaveBeenCalled();
      expect(credits.topUp).not.toHaveBeenCalled();
    });

    it('keys idempotency on the transactionId', async () => {
      const svc = build();
      await svc.confirmPurchase('company-a', 'jws');

      const values = db.values.mock.calls[0][0];
      expect(values.appleTransactionId).toBe('txn-456');
      expect(values.companyId).toBe('company-a');
      expect(values.status).toBe('paid');
    });

    it('scopes the invoice to the calling company', async () => {
      const svc = build();
      await svc.confirmPurchase('company-b', 'jws');
      expect(db.values.mock.calls[0][0].companyId).toBe('company-b');
    });
  });

  describe('credits', () => {
    it('does not top up when the plan grants no credits', async () => {
      const svc = build();
      appleIap.mapProductIdToPlan.mockResolvedValue({
        plan: { ...plan, monthlyCredits: 0 },
        billingCycle: 'monthly',
      });

      await svc.confirmPurchase('company-a', 'jws');
      expect(subscriptions.activate).toHaveBeenCalled();
      expect(credits.topUp).not.toHaveBeenCalled();
    });
  });

  describe('purchase date', () => {
    it('records the Apple purchase date on the invoice', async () => {
      const svc = build();
      await svc.confirmPurchase('company-a', 'jws');
      expect(db.values.mock.calls[0][0].paidAt).toEqual(
        new Date(1_700_000_000_000),
      );
    });

    it('falls back to now when Apple omits the purchase date', async () => {
      const svc = build();
      appleIap.verifyTransaction.mockResolvedValue(
        txn({ purchaseDate: undefined }),
      );

      await svc.confirmPurchase('company-a', 'jws');
      expect(db.values.mock.calls[0][0].paidAt).toBeInstanceOf(Date);
    });
  });
});
