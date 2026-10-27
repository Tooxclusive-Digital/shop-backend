import { createHmac } from 'crypto';
import { BadRequestException } from '@nestjs/common';
import { PaystackWebhookController } from '../paystack-webhook.controller';

// nanoid ships ESM only, which Jest's CommonJS transform can't load.
jest.mock('nanoid', () => ({ nanoid: () => 'testref1' }));

const PLATFORM_KEY = 'sk_test_platform';
const ATTEMPT_ID = '01a100aa-0aba-7744-aaf8-d7d55cac541b';
const LINK_ID = '01a100aa-0aba-7744-9f31-0c2e6b1a7d40';

// How Paystack signs a delivery: HMAC-SHA512 of the raw body with the account's secret key.
const sign = (body: string, key = PLATFORM_KEY) =>
  createHmac('sha512', key).update(body).digest('hex');

describe('PaystackWebhookController', () => {
  const originalKey = process.env.PAYSTACK_PLATFORM_SECRET_KEY;
  beforeAll(() => {
    process.env.PAYSTACK_PLATFORM_SECRET_KEY = PLATFORM_KEY;
  });
  afterAll(() => {
    process.env.PAYSTACK_PLATFORM_SECRET_KEY = originalKey;
  });

  let billingPaystack: { validateWebhookSignature: jest.Mock };
  let billing: { handleEvent: jest.Mock };
  let paystack: { validateWebhookSignature: jest.Mock };
  let cardPayments: { confirmById: jest.Mock };
  let paymentLinks: {
    getByIdRaw: jest.Mock;
    confirmPaystackPayment: jest.Mock;
  };
  let refunds: { recordRefundEvent: jest.Mock };
  let walletPayouts: { handleTransferEvent: jest.Mock };
  let bookingPayments: { confirmById: jest.Mock };
  let controller: PaystackWebhookController;

  beforeEach(() => {
    billingPaystack = { validateWebhookSignature: jest.fn(() => false) };
    billing = { handleEvent: jest.fn() };
    paystack = {
      // Same check as PaystackService.validateWebhookSignature.
      validateWebhookSignature: jest.fn(
        (raw: Buffer, signature: string, key: string) =>
          signature === sign(raw.toString('utf8'), key),
      ),
    };
    cardPayments = {
      confirmById: jest
        .fn()
        .mockResolvedValue({ state: 'paid', orderId: 'order-1' }),
    };
    paymentLinks = {
      getByIdRaw: jest.fn().mockResolvedValue({ id: LINK_ID }),
      confirmPaystackPayment: jest.fn(),
    };
    refunds = { recordRefundEvent: jest.fn() };
    walletPayouts = { handleTransferEvent: jest.fn() };
    bookingPayments = {
      confirmById: jest
        .fn()
        .mockResolvedValue({ state: 'paid', appointmentId: 'appt-1' }),
    };

    controller = new PaystackWebhookController(
      billingPaystack as any,
      billing as any,
      paystack as any,
      paymentLinks as any,
      refunds as any,
      cardPayments as any,
      walletPayouts as any,
      bookingPayments as any,
    );
  });

  const deliver = (event: unknown, signature?: string) => {
    const body = JSON.stringify(event);
    return controller.handleWebhook(
      { rawBody: Buffer.from(body) },
      signature ?? sign(body),
    );
  };

  const charge = (data: Record<string, any>) => ({
    event: 'charge.success',
    id: 42,
    data: { status: 'success', reference: 'REF-1', amount: 100, ...data },
  });

  const nothingHandled = () => {
    expect(billing.handleEvent).not.toHaveBeenCalled();
    expect(paymentLinks.confirmPaystackPayment).not.toHaveBeenCalled();
    expect(cardPayments.confirmById).not.toHaveBeenCalled();
    expect(refunds.recordRefundEvent).not.toHaveBeenCalled();
    expect(walletPayouts.handleTransferEvent).not.toHaveBeenCalled();
  };

  describe('plan auto-renewal beside the storefronts', () => {
    it('routes a storefront checkout charge to its checkout, never billing', async () => {
      await deliver(charge({ metadata: { attemptId: ATTEMPT_ID } }));
      expect(cardPayments.confirmById).toHaveBeenCalledWith(ATTEMPT_ID);
      expect(billing.handleEvent).not.toHaveBeenCalled();
    });

    it('routes a charge made by a Paystack subscription to billing', async () => {
      await deliver(
        charge({
          metadata: { invoice_action: 'create' },
          plan: { plan_code: 'PLN_1' },
        }),
      );
      expect(billing.handleEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'charge.success',
          data: expect.objectContaining({
            metadata: { invoice_action: 'create' },
          }),
        }),
      );
      expect(cardPayments.confirmById).not.toHaveBeenCalled();
      expect(paymentLinks.confirmPaystackPayment).not.toHaveBeenCalled();
    });

    it('sends a charge with no billing or storefront marker nowhere', async () => {
      await deliver(
        charge({ metadata: { referrer: 'https://paystack.com/x' } }),
      );
      nothingHandled();
    });

    it.each(['invoice.create', 'invoice.update', 'subscription.not_renew'])(
      'routes %s to billing',
      async (event) => {
        await deliver({ event, data: { subscription_code: 'SUB_1' } });
        expect(billing.handleEvent).toHaveBeenCalledTimes(1);
        expect(cardPayments.confirmById).not.toHaveBeenCalled();
      },
    );
  });

  describe('signature', () => {
    it('declines a delivery not signed with our key', async () => {
      await expect(
        deliver(charge({ metadata: { attemptId: ATTEMPT_ID } }), 'forged'),
      ).rejects.toBeInstanceOf(BadRequestException);
      nothingHandled();
    });

    it("declines one signed with a merchant's own key", async () => {
      const event = charge({ metadata: { attemptId: ATTEMPT_ID } });
      await expect(
        deliver(event, sign(JSON.stringify(event), 'sk_live_merchant')),
      ).rejects.toBeInstanceOf(BadRequestException);
      nothingHandled();
    });

    it('accepts the billing key, which is the same account', async () => {
      billingPaystack.validateWebhookSignature.mockReturnValue(true);

      await expect(
        deliver(
          charge({ metadata: { attemptId: ATTEMPT_ID } }),
          'billing-signed',
        ),
      ).resolves.toEqual({ received: true });
      expect(cardPayments.confirmById).toHaveBeenCalledTimes(1);
    });

    it('acknowledges an empty body', async () => {
      await expect(
        controller.handleWebhook({ rawBody: Buffer.alloc(0) }, ''),
      ).resolves.toEqual({ received: true });
      nothingHandled();
    });
  });

  describe('routing', () => {
    it.each(['subscription_payment', 'credit_topup'])(
      'hands a %s to billing',
      async (type) => {
        await deliver(charge({ metadata: { type, companyId: 'company-1' } }));

        expect(billing.handleEvent).toHaveBeenCalledWith(
          expect.objectContaining({
            event: 'charge.success',
            data: expect.objectContaining({
              metadata: { type, companyId: 'company-1' },
            }),
          }),
        );
        expect(cardPayments.confirmById).not.toHaveBeenCalled();
      },
    );

    it('confirms a payment-link charge through the link', async () => {
      await deliver(
        charge({
          reference: `pl_${LINK_ID}_abc12345`,
          metadata: { paymentLinkId: LINK_ID },
        }),
      );

      expect(paymentLinks.getByIdRaw).toHaveBeenCalledWith(LINK_ID);
      expect(paymentLinks.confirmPaystackPayment).toHaveBeenCalledWith(
        { id: LINK_ID },
        `pl_${LINK_ID}_abc12345`,
        'webhook',
        '42',
      );
    });

    it('finds the link from the reference when metadata is missing', async () => {
      await deliver(
        charge({ reference: `pl_${LINK_ID}_abc12345`, metadata: '' }),
      );

      expect(paymentLinks.getByIdRaw).toHaveBeenCalledWith(LINK_ID);
      expect(paymentLinks.confirmPaystackPayment).toHaveBeenCalledTimes(1);
    });

    it("doesn't look up a link id that isn't a uuid", async () => {
      await deliver(charge({ metadata: { paymentLinkId: "1' OR 1=1" } }));

      expect(paymentLinks.getByIdRaw).not.toHaveBeenCalled();
      nothingHandled();
    });

    it('records nothing for a link that no longer exists', async () => {
      paymentLinks.getByIdRaw.mockResolvedValue(null);

      await deliver(charge({ metadata: { paymentLinkId: LINK_ID } }));

      expect(paymentLinks.confirmPaystackPayment).not.toHaveBeenCalled();
    });

    it('confirms a booking payment through its attempt', async () => {
      await deliver(charge({ metadata: { bookingAttemptId: ATTEMPT_ID } }));

      expect(bookingPayments.confirmById).toHaveBeenCalledWith(ATTEMPT_ID);
      expect(cardPayments.confirmById).not.toHaveBeenCalled();
    });

    it('confirms a card checkout payment through its attempt', async () => {
      await deliver(
        charge({
          reference: 'CHK-d7d55cac541b',
          metadata: { checkoutId: 'checkout-1', attemptId: ATTEMPT_ID },
        }),
      );

      expect(cardPayments.confirmById).toHaveBeenCalledWith(ATTEMPT_ID);
    });

    it("doesn't look up an attempt id that isn't a uuid", async () => {
      await deliver(charge({ metadata: { attemptId: 'abc' } }));

      expect(cardPayments.confirmById).not.toHaveBeenCalled();
    });

    it('no longer acts on order ids in metadata', async () => {
      await deliver(charge({ metadata: { orderId: ATTEMPT_ID } }));

      nothingHandled();
    });

    it('reads metadata Paystack sends as a JSON string', async () => {
      await deliver(
        charge({ metadata: JSON.stringify({ attemptId: ATTEMPT_ID }) }),
      );

      expect(cardPayments.confirmById).toHaveBeenCalledWith(ATTEMPT_ID);
    });

    it('records a refund update', async () => {
      await deliver({
        event: 'refund.processed',
        data: {
          transaction_reference: 'ORD-000169-d7d55cac541b',
          amount: 250_000,
          currency: 'NGN',
          reference: 'RFD-1',
        },
      });

      expect(refunds.recordRefundEvent).toHaveBeenCalledWith({
        transactionReference: 'ORD-000169-d7d55cac541b',
        status: 'processed',
        amountMinor: 250_000,
        currency: 'NGN',
        refundReference: 'RFD-1',
      });
    });

    it('passes transfer events to wallet payouts', async () => {
      const data = { reference: 'wallet-payout-abc', status: 'success' };
      await deliver({ event: 'transfer.success', data });

      expect(walletPayouts.handleTransferEvent).toHaveBeenCalledWith(
        'transfer.success',
        data,
      );
    });

    it('passes Paystack subscription events to billing, which ignores them', async () => {
      const event = { event: 'subscription.disable', data: {} };
      await deliver(event);

      expect(billing.handleEvent).toHaveBeenCalledWith(event);
    });

    it.each([
      [
        'an event we have no use for',
        { event: 'customeridentification.success', data: {} },
      ],
      [
        'a charge that is no checkout, link or plan',
        { event: 'charge.success', data: { reference: 'POS-1', metadata: {} } },
      ],
    ])('leaves alone %s', async (_label, event) => {
      await expect(deliver(event)).resolves.toEqual({ received: true });
      nothingHandled();
    });
  });

  it('acknowledges even when handling fails, so Paystack stops retrying', async () => {
    cardPayments.confirmById.mockRejectedValue(new Error('database down'));

    await expect(
      deliver(charge({ metadata: { attemptId: ATTEMPT_ID } })),
    ).resolves.toEqual({ received: true });
  });
});
