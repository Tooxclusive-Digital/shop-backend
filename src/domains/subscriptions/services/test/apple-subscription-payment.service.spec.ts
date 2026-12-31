import { BadRequestException, ConflictException } from '@nestjs/common';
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
  let subscriptions: {
    getByCompany: jest.Mock;
    getByAppleOriginalTransactionId: jest.Mock;
    activate: jest.Mock;
    cancel: jest.Mock;
  };
  let billingPaystack: { disableSubscription: jest.Mock };
  let credits: { topUp: jest.Mock };
  let insertedRows: unknown[];
  // The invoice already holding this transaction, read when the insert
  // loses the idempotency race.
  let recordedRows: unknown[];
  let db: any;

  const build = () => {
    insertedRows = [{ id: 'invoice-1' }];
    recordedRows = [];
    appleIap = {
      verifyTransaction: jest.fn().mockResolvedValue(txn()),
      mapProductIdToPlan: jest
        .fn()
        .mockResolvedValue({ plan, billingCycle: 'monthly' }),
    };
    subscriptions = {
      getByCompany: jest.fn().mockResolvedValue(null),
      getByAppleOriginalTransactionId: jest.fn().mockResolvedValue(null),
      activate: jest.fn().mockResolvedValue(undefined),
      cancel: jest.fn().mockResolvedValue(undefined),
    };
    billingPaystack = {
      disableSubscription: jest.fn().mockResolvedValue({ success: true }),
    };
    credits = { topUp: jest.fn().mockResolvedValue(undefined) };

    let mode: 'insert' | 'select' = 'insert';
    const chain: any = {
      transaction: jest.fn((run) => run(chain)),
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

    return new AppleSubscriptionPaymentService(
      db,
      appleIap as any,
      subscriptions as any,
      billingPaystack as any,
      credits as any,
    );
  };

  it("activates to Apple's own end date", async () => {
    const svc = build();
    const expiresDate = Date.parse('2026-08-10T09:39:00.000Z');
    appleIap.verifyTransaction.mockResolvedValue(txn({ expiresDate }));

    await svc.confirmPurchase('company-a', 'signed-jws');

    expect(subscriptions.activate.mock.calls[0][5]).toEqual({
      periodEnd: new Date(expiresDate),
    });
  });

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

  describe('ownership', () => {
    /**
     * An App Store subscription follows the Apple ID, not the SalesCenta
     * login. Restoring on a phone signed into a different company must
     * not hand it that purchase — or cancel anything it already has.
     */
    it('rejects a transaction already linked to another company, before any side effect', async () => {
      const svc = build();
      subscriptions.getByAppleOriginalTransactionId.mockResolvedValue({
        companyId: 'company-b',
      });
      subscriptions.getByCompany.mockResolvedValue({
        billingProvider: 'paystack',
        status: 'active',
        paystackSubscriptionCode: 'SUB_123',
        paystackEmailToken: 'tok_abc',
      });

      await expect(svc.confirmPurchase('company-a', 'jws')).rejects.toThrow(
        ConflictException,
      );
      expect(db.insert).not.toHaveBeenCalled();
      expect(subscriptions.activate).not.toHaveBeenCalled();
      expect(subscriptions.cancel).not.toHaveBeenCalled();
      expect(billingPaystack.disableSubscription).not.toHaveBeenCalled();
    });

    it('allows a re-confirm by the company that already owns the transaction', async () => {
      const svc = build();
      subscriptions.getByAppleOriginalTransactionId.mockResolvedValue({
        companyId: 'company-a',
      });

      await svc.confirmPurchase('company-a', 'jws');
      expect(subscriptions.activate).toHaveBeenCalled();
    });

    it('rejects when the transaction was recorded by another company whose activation never finished', async () => {
      const svc = build();
      insertedRows = [];
      recordedRows = [{ companyId: 'company-b' }];

      await expect(svc.confirmPurchase('company-a', 'jws')).rejects.toThrow(
        ConflictException,
      );
      expect(subscriptions.activate).not.toHaveBeenCalled();
      expect(credits.topUp).not.toHaveBeenCalled();
    });
  });

  describe('cross-rail switch-over', () => {
    // StoreKit has already charged the user by the time confirmPurchase()
    // runs — there is no "reject and refund" available to us, so an
    // active Paystack subscription can no longer be a hard block (that
    // left a paying customer with nothing activated). Apple wins:
    // activate it, then best-effort cancel the old Paystack subscription
    // so it doesn't keep billing too.
    it.each(['trialing', 'active'])(
      'activates on Apple, then cancels the Paystack subscription (%s)',
      async (status) => {
        const svc = build();
        subscriptions.getByCompany.mockResolvedValue({
          billingProvider: 'paystack',
          status,
          paystackSubscriptionCode: 'SUB_123',
          paystackEmailToken: 'tok_abc',
        });

        await svc.confirmPurchase('company-a', 'jws');

        expect(billingPaystack.disableSubscription).toHaveBeenCalledWith(
          'SUB_123',
          'tok_abc',
        );
        expect(
          billingPaystack.disableSubscription.mock.invocationCallOrder[0],
        ).toBeGreaterThan(subscriptions.activate.mock.invocationCallOrder[0]);
        // activate() overwrites the row, so marking it cancelled would
        // cancel the Apple subscription just activated.
        expect(subscriptions.cancel).not.toHaveBeenCalled();
      },
    );

    it('leaves the Paystack subscription untouched when activation fails', async () => {
      const svc = build();
      subscriptions.getByCompany.mockResolvedValue({
        billingProvider: 'paystack',
        status: 'active',
        paystackSubscriptionCode: 'SUB_123',
        paystackEmailToken: 'tok_abc',
      });
      subscriptions.activate.mockRejectedValue(new Error('db down'));

      await expect(svc.confirmPurchase('company-a', 'jws')).rejects.toThrow(
        'db down',
      );
      expect(billingPaystack.disableSubscription).not.toHaveBeenCalled();
      expect(subscriptions.cancel).not.toHaveBeenCalled();
    });

    it('skips the Paystack API call when there is no subscription code (quarterly/semiannual one-time charges)', async () => {
      const svc = build();
      subscriptions.getByCompany.mockResolvedValue({
        billingProvider: 'paystack',
        status: 'active',
        paystackSubscriptionCode: null,
        paystackEmailToken: null,
      });

      await svc.confirmPurchase('company-a', 'jws');

      expect(billingPaystack.disableSubscription).not.toHaveBeenCalled();
      expect(subscriptions.activate).toHaveBeenCalled();
    });

    it('still activates on Apple even when the Paystack cancel call fails', async () => {
      const svc = build();
      subscriptions.getByCompany.mockResolvedValue({
        billingProvider: 'paystack',
        status: 'active',
        paystackSubscriptionCode: 'SUB_123',
        paystackEmailToken: 'tok_abc',
      });
      billingPaystack.disableSubscription.mockRejectedValue(
        new Error('Paystack API down'),
      );

      await expect(
        svc.confirmPurchase('company-a', 'jws'),
      ).resolves.toBeUndefined();
      expect(subscriptions.activate).toHaveBeenCalled();
    });

    it('allows when the existing paystack subscription is not active', async () => {
      const svc = build();
      subscriptions.getByCompany.mockResolvedValue({
        billingProvider: 'paystack',
        status: 'expired',
      });

      await svc.confirmPurchase('company-a', 'jws');
      expect(subscriptions.activate).toHaveBeenCalled();
      expect(subscriptions.cancel).not.toHaveBeenCalled();
    });

    /**
     * An existing ACTIVE apple subscription is a legitimate re-confirm
     * (Restore Purchases, retried confirm) and must not be treated as a
     * conflict — the idempotency gate below decides whether side
     * effects re-run.
     */
    it('does NOT cancel or block on an existing active apple subscription', async () => {
      const svc = build();
      subscriptions.getByCompany.mockResolvedValue({
        billingProvider: 'apple',
        status: 'active',
      });

      await expect(
        svc.confirmPurchase('company-a', 'jws'),
      ).resolves.toBeUndefined();
      expect(subscriptions.cancel).not.toHaveBeenCalled();
    });

    /**
     * Tapping a different tier while already subscribed via Apple (e.g.
     * Pro -> Growth) is not a conflict to block and not a Paystack
     * switch-over — StoreKit itself already replaced the entitlement on
     * Apple's side by the time this runs. The only local responsibility
     * is to activate the new plan (never call `cancel` — there is
     * nothing local to cancel, Apple already did it) while still logging
     * that this was a same-rail plan switch, not a fresh purchase.
     */
    it('activates the new plan without cancelling anything on an Apple-to-Apple plan switch', async () => {
      const svc = build();
      subscriptions.getByCompany.mockResolvedValue({
        billingProvider: 'apple',
        status: 'active',
        planId: 'plan-old-pro',
      });

      await svc.confirmPurchase('company-a', 'jws');

      expect(subscriptions.cancel).not.toHaveBeenCalled();
      expect(billingPaystack.disableSubscription).not.toHaveBeenCalled();
      expect(subscriptions.activate).toHaveBeenCalledWith(
        'company-a',
        'plan-1',
        'monthly',
        'apple',
        {
          appleOriginalTransactionId: 'orig-123',
          appleTransactionId: 'txn-456',
        },
        { periodEnd: null },
      );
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
        { periodEnd: null },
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
     * appleTransactionId rejects the insert AND the subscription is
     * already active for that exact transaction, no side effects re-run.
     */
    it('skips activation and credits when the transaction was already confirmed and activated', async () => {
      const svc = build();
      insertedRows = []; // onConflictDoNothing produced no row
      subscriptions.getByCompany.mockResolvedValue({
        status: 'active',
        appleTransactionId: 'txn-456',
      });

      await expect(
        svc.confirmPurchase('company-a', 'jws'),
      ).resolves.toBeUndefined();

      expect(subscriptions.activate).not.toHaveBeenCalled();
      expect(credits.topUp).not.toHaveBeenCalled();
    });

    /**
     * The bug this was built to fix: a prior attempt inserted the paid
     * invoice (winning the unique index) but crashed/errored before
     * activate() ran — leaving the subscription NOT active for this
     * transaction forever, with the unique index blocking every retry.
     * Must retry activation rather than silently skip it.
     */
    it('retries activation when the invoice exists but the subscription was never actually activated for it', async () => {
      const svc = build();
      insertedRows = []; // onConflictDoNothing produced no row
      subscriptions.getByCompany.mockResolvedValue({
        status: 'cancelled',
        appleTransactionId: null,
      });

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
        { periodEnd: null },
      );
      expect(credits.topUp).toHaveBeenCalled();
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
