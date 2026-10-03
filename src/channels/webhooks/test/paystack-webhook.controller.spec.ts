import { createHmac } from 'crypto';
import { BadRequestException } from '@nestjs/common';
import { PaystackWebhookController } from '../paystack-webhook.controller';

// nanoid ships ESM only, which Jest's CommonJS transform can't load.
jest.mock('nanoid', () => ({ nanoid: () => 'testref1' }));

const PLATFORM_KEY = 'sk_test_platform';
const ORDER_ID = '01a100aa-0aba-7744-aaf8-d7d55cac541b';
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
  let paystack: {
    validateWebhookSignature: jest.Mock;
    syncOrderPayment: jest.Mock;
  };
  let paymentLinks: {
    getByIdRaw: jest.Mock;
    confirmPaystackPayment: jest.Mock;
  };
  let refunds: { recordRefundEvent: jest.Mock };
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
      syncOrderPayment: jest.fn().mockResolvedValue('synced'),
    };
    paymentLinks = {
      getByIdRaw: jest.fn().mockResolvedValue({ id: LINK_ID }),
      confirmPaystackPayment: jest.fn(),
    };
    refunds = { recordRefundEvent: jest.fn() };

    controller = new PaystackWebhookController(
      billingPaystack as any,
      billing as any,
      paystack as any,
      paymentLinks as any,
      refunds as any,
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
    expect(paystack.syncOrderPayment).not.toHaveBeenCalled();
    expect(refunds.recordRefundEvent).not.toHaveBeenCalled();
  };

  describe('signature', () => {
    it('declines a delivery not signed with our key', async () => {
      await expect(
        deliver(charge({ metadata: { orderId: ORDER_ID } }), 'forged'),
      ).rejects.toBeInstanceOf(BadRequestException);
      nothingHandled();
    });

    it("declines one signed with a merchant's own key", async () => {
      const event = charge({ metadata: { orderId: ORDER_ID } });
      await expect(
        deliver(event, sign(JSON.stringify(event), 'sk_live_merchant')),
      ).rejects.toBeInstanceOf(BadRequestException);
      nothingHandled();
    });

    it('accepts the billing key, which is the same account', async () => {
      billingPaystack.validateWebhookSignature.mockReturnValue(true);

      await expect(
        deliver(charge({ metadata: { orderId: ORDER_ID } }), 'billing-signed'),
      ).resolves.toEqual({ received: true });
      expect(paystack.syncOrderPayment).toHaveBeenCalledTimes(1);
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
        expect(paystack.syncOrderPayment).not.toHaveBeenCalled();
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

    it('syncs an order charge by asking Paystack about it', async () => {
      await deliver(
        charge({
          reference: 'ORD-000169-d7d55cac541b',
          metadata: { orderId: ORDER_ID },
        }),
      );

      expect(paystack.syncOrderPayment).toHaveBeenCalledWith(
        ORDER_ID,
        'ORD-000169-d7d55cac541b',
      );
    });

    it('reads metadata Paystack sends as a JSON string', async () => {
      await deliver(
        charge({ metadata: JSON.stringify({ orderId: ORDER_ID }) }),
      );

      expect(paystack.syncOrderPayment).toHaveBeenCalledWith(ORDER_ID, 'REF-1');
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

    it('passes Paystack subscription events to billing, which ignores them', async () => {
      const event = { event: 'subscription.disable', data: {} };
      await deliver(event);

      expect(billing.handleEvent).toHaveBeenCalledWith(event);
    });

    it.each([
      ['an event we have no use for', { event: 'transfer.success', data: {} }],
      [
        'a charge that is no order, link or plan',
        { event: 'charge.success', data: { reference: 'POS-1', metadata: {} } },
      ],
    ])('leaves alone %s', async (_label, event) => {
      await expect(deliver(event)).resolves.toEqual({ received: true });
      nothingHandled();
    });
  });

  it('acknowledges even when handling fails, so Paystack stops retrying', async () => {
    paystack.syncOrderPayment.mockRejectedValue(new Error('database down'));

    await expect(
      deliver(charge({ metadata: { orderId: ORDER_ID } })),
    ).resolves.toEqual({ received: true });
  });
});
