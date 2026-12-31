import { NotificationTypeV2 } from '@apple/app-store-server-library';
import { AppleWebhookService } from '../apple-webhook.service';

/**
 * The webhook maps Apple's notification types onto subscription state.
 * Two failure modes matter: mapping a type to the WRONG state (e.g.
 * cancelling on a billing retry, which locks out a paying customer), and
 * throwing on an unresolvable notification (Apple retries non-2xx forever).
 */

const notification = (
  notificationType: string,
  over: Record<string, unknown> = {},
) => ({
  notificationType,
  subtype: undefined,
  data: { signedTransactionInfo: 'signed-txn' },
  ...over,
});

describe('AppleWebhookService', () => {
  let appleIap: {
    decodeNotification: jest.Mock;
    verifyTransaction: jest.Mock;
  };
  let subscriptions: {
    getByAppleOriginalTransactionId: jest.Mock;
    getByCompany: jest.Mock;
    renew: jest.Mock;
    markPastDue: jest.Mock;
    markExpired: jest.Mock;
    cancel: jest.Mock;
  };
  let plans: { getById: jest.Mock };
  let credits: { topUp: jest.Mock };
  let payments: { confirmPurchase: jest.Mock };

  const build = () => {
    appleIap = {
      decodeNotification: jest.fn(),
      verifyTransaction: jest
        .fn()
        .mockResolvedValue({ originalTransactionId: 'orig-123' }),
    };
    subscriptions = {
      getByAppleOriginalTransactionId: jest.fn().mockResolvedValue({
        companyId: 'company-a',
        planId: 'plan-1',
        billingCycle: 'monthly',
      }),
      getByCompany: jest.fn().mockResolvedValue({
        planId: 'plan-1',
        billingCycle: 'monthly',
      }),
      renew: jest.fn().mockResolvedValue(undefined),
      markPastDue: jest.fn().mockResolvedValue(undefined),
      markExpired: jest.fn().mockResolvedValue(undefined),
      cancel: jest.fn().mockResolvedValue(undefined),
    };
    plans = {
      getById: jest.fn().mockResolvedValue({
        id: 'plan-1',
        name: 'Growth',
        monthlyCredits: 500,
      }),
    };
    credits = { topUp: jest.fn().mockResolvedValue(undefined) };
    payments = { confirmPurchase: jest.fn().mockResolvedValue(undefined) };

    return new AppleWebhookService(
      appleIap as any,
      subscriptions as any,
      plans as any,
      credits as any,
      payments as any,
    );
  };

  describe('processWebhook', () => {
    it('delegates decoding (and therefore signature verification) to the IAP service', async () => {
      const svc = build();
      appleIap.decodeNotification.mockResolvedValue({
        notificationType: 'TEST',
      });

      await svc.processWebhook('signed-payload');
      expect(appleIap.decodeNotification).toHaveBeenCalledWith(
        'signed-payload',
      );
    });
  });

  describe('resolution guards — must not throw, Apple retries non-2xx', () => {
    it('returns quietly when the notification carries no transaction info', async () => {
      const svc = build();
      await expect(
        svc.handleEvent({ notificationType: 'TEST', data: {} } as any),
      ).resolves.toBeUndefined();
      expect(appleIap.verifyTransaction).not.toHaveBeenCalled();
    });

    it('returns quietly when the transaction fails verification', async () => {
      const svc = build();
      appleIap.verifyTransaction.mockRejectedValue(new Error('bad sig'));

      await expect(
        svc.handleEvent(notification(NotificationTypeV2.DID_RENEW) as any),
      ).resolves.toBeUndefined();
      expect(subscriptions.renew).not.toHaveBeenCalled();
    });

    it('returns quietly when the transaction has no originalTransactionId', async () => {
      const svc = build();
      appleIap.verifyTransaction.mockResolvedValue({});

      await expect(
        svc.handleEvent(notification(NotificationTypeV2.DID_RENEW) as any),
      ).resolves.toBeUndefined();
      expect(
        subscriptions.getByAppleOriginalTransactionId,
      ).not.toHaveBeenCalled();
    });

    it('returns quietly when no subscription maps to the transaction', async () => {
      const svc = build();
      subscriptions.getByAppleOriginalTransactionId.mockResolvedValue(null);

      await expect(
        svc.handleEvent(notification(NotificationTypeV2.EXPIRED) as any),
      ).resolves.toBeUndefined();
      expect(subscriptions.markExpired).not.toHaveBeenCalled();
    });

    it('resolves the company via originalTransactionId, never from the payload', async () => {
      const svc = build();
      await svc.handleEvent(notification(NotificationTypeV2.EXPIRED) as any);
      expect(
        subscriptions.getByAppleOriginalTransactionId,
      ).toHaveBeenCalledWith('orig-123');
      expect(subscriptions.markExpired).toHaveBeenCalledWith('company-a');
    });
  });

  describe('renewal', () => {
    it("renews to Apple's own end date and tops up credits on DID_RENEW", async () => {
      const svc = build();
      const expiresDate = Date.parse('2026-08-10T09:39:00.000Z');
      appleIap.verifyTransaction.mockResolvedValue({
        originalTransactionId: 'orig-123',
        expiresDate,
      });
      await svc.handleEvent(notification(NotificationTypeV2.DID_RENEW) as any);

      expect(subscriptions.renew).toHaveBeenCalledWith('company-a', {
        periodEnd: new Date(expiresDate),
      });
      expect(credits.topUp).toHaveBeenCalledWith(
        'company-a',
        500,
        'email',
        'Plan credits — Growth',
      );
    });

    it('multiplies renewal credits by the billing cycle', async () => {
      const svc = build();
      subscriptions.getByCompany.mockResolvedValue({
        planId: 'plan-1',
        billingCycle: 'annual',
      });

      await svc.handleEvent(notification(NotificationTypeV2.DID_RENEW) as any);
      expect(credits.topUp).toHaveBeenCalledWith(
        'company-a',
        6000,
        'email',
        'Plan credits — Growth',
      );
    });

    it('still renews when the plan lookup fails', async () => {
      const svc = build();
      plans.getById.mockRejectedValue(new Error('gone'));

      await expect(
        svc.handleEvent(notification(NotificationTypeV2.DID_RENEW) as any),
      ).resolves.toBeUndefined();
      expect(subscriptions.renew).toHaveBeenCalled();
      expect(credits.topUp).not.toHaveBeenCalled();
    });
  });

  describe('state transitions', () => {
    /**
     * A billing retry must NOT cancel or expire — the subscriber is still
     * entitled during Apple's retry window. Marking this terminal would
     * lock out a customer whose card recovers.
     */
    it('marks past_due (not expired/cancelled) on DID_FAIL_TO_RENEW', async () => {
      const svc = build();
      await svc.handleEvent(
        notification(NotificationTypeV2.DID_FAIL_TO_RENEW) as any,
      );

      expect(subscriptions.markPastDue).toHaveBeenCalledWith('company-a');
      expect(subscriptions.markExpired).not.toHaveBeenCalled();
      expect(subscriptions.cancel).not.toHaveBeenCalled();
    });

    it.each([
      NotificationTypeV2.EXPIRED,
      NotificationTypeV2.GRACE_PERIOD_EXPIRED,
      NotificationTypeV2.RENEWAL_EXTENDED,
      NotificationTypeV2.REVOKE,
    ])('marks expired on %s', async (type) => {
      const svc = build();
      await svc.handleEvent(notification(type) as any);
      expect(subscriptions.markExpired).toHaveBeenCalledWith('company-a');
    });

    it('cancels on REFUND without clawing back credits', async () => {
      const svc = build();
      await svc.handleEvent(notification(NotificationTypeV2.REFUND) as any);

      expect(subscriptions.cancel).toHaveBeenCalledWith(
        'company-a',
        'Refunded via App Store',
      );
      expect(credits.topUp).not.toHaveBeenCalled();
    });
  });

  describe('no-op notifications', () => {
    /**
     * Auto-renew off does NOT end entitlement — the subscriber keeps
     * access until the period ends, when EXPIRED arrives naturally.
     * Cancelling here would cut off a customer who already paid.
     */
    it('makes no state change on DID_CHANGE_RENEWAL_STATUS', async () => {
      const svc = build();
      await svc.handleEvent(
        notification(NotificationTypeV2.DID_CHANGE_RENEWAL_STATUS, {
          subtype: 'AUTO_RENEW_DISABLED',
        }) as any,
      );

      expect(subscriptions.cancel).not.toHaveBeenCalled();
      expect(subscriptions.markExpired).not.toHaveBeenCalled();
      expect(subscriptions.markPastDue).not.toHaveBeenCalled();
    });

    // Left to the app, a lapsed merchant who paid Apple again stayed
    // locked out until they next opened it.
    it('confirms the purchase itself on SUBSCRIBED', async () => {
      const svc = build();
      appleIap.verifyTransaction.mockResolvedValue({
        originalTransactionId: 'orig-123',
        expiresDate: Date.now() + 86_400_000,
      });
      await svc.handleEvent(notification(NotificationTypeV2.SUBSCRIBED) as any);

      expect(payments.confirmPurchase).toHaveBeenCalledTimes(1);
      expect(payments.confirmPurchase).toHaveBeenCalledWith(
        'company-a',
        'signed-txn',
      );
      // confirmPurchase adds the credits; adding them here doubles them.
      expect(credits.topUp).not.toHaveBeenCalled();
    });

    it.each([
      ['whose period is over', { expiresDate: Date.now() - 1000 }],
      [
        'that was refunded',
        {
          expiresDate: Date.now() + 86_400_000,
          revocationDate: Date.now() - 1000,
        },
      ],
    ])('ignores a late SUBSCRIBED %s', async (_, over) => {
      const svc = build();
      appleIap.verifyTransaction.mockResolvedValue({
        originalTransactionId: 'orig-123',
        ...over,
      });
      await svc.handleEvent(notification(NotificationTypeV2.SUBSCRIBED) as any);

      expect(payments.confirmPurchase).not.toHaveBeenCalled();
    });

    it('lets a failed SUBSCRIBED fail, so Apple sends it again', async () => {
      const svc = build();
      payments.confirmPurchase.mockRejectedValue(new Error('db down'));

      await expect(
        svc.handleEvent(notification(NotificationTypeV2.SUBSCRIBED) as any),
      ).rejects.toThrow('db down');
    });

    it('makes no state change on PRICE_INCREASE', async () => {
      const svc = build();
      await svc.handleEvent(
        notification(NotificationTypeV2.PRICE_INCREASE) as any,
      );
      expect(subscriptions.markExpired).not.toHaveBeenCalled();
    });

    it('ignores an unknown notification type without throwing', async () => {
      const svc = build();
      await expect(
        svc.handleEvent(notification('SOME_FUTURE_TYPE') as any),
      ).resolves.toBeUndefined();
      expect(subscriptions.markExpired).not.toHaveBeenCalled();
      expect(subscriptions.cancel).not.toHaveBeenCalled();
    });
  });
});
