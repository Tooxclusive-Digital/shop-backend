import { BadRequestException } from '@nestjs/common';
import {
  chargePaysLink,
  PaymentLinksService,
} from 'src/domains/billing/payment-links/payment-links.service';
import { StorefrontPaymentLinksController } from '../payment-links.controller';
import { PaymentLinksWebhookController } from '../payment-links-webhook.controller';

// nanoid ships ESM only, which Jest's CommonJS transform can't load.
jest.mock('nanoid', () => ({ nanoid: () => 'testref1' }));

const link = {
  id: '01a100aa-0aba-7744-aaf8-d7d55cac541b',
  token: 'tok_1',
  title: 'Bridal fitting',
  companyId: 'company-1',
  storeId: 'store-1',
  amountMinor: 500_000 * 100,
  currency: 'NGN',
};
const otherLinkId = '01a100aa-0aba-7744-9f31-0c2e6b1a7d40';

// What our initiatePayment creates at Paystack for this link.
const charge = (overrides: Record<string, any> = {}) => ({
  status: 'success',
  reference: `pl_${link.id}_testref1`,
  amount: link.amountMinor,
  currency: 'NGN',
  paid_at: '2026-10-03T12:00:00.000Z',
  subaccount: { subaccount_code: 'ACCT_mine' },
  metadata: { paymentLinkId: link.id, paymentLinkToken: link.token },
  ...overrides,
});

describe('chargePaysLink', () => {
  const facts = (data: ReturnType<typeof charge>) => ({
    reference: data.reference,
    metadata: data.metadata,
    amountMinor: data.amount,
    currency: data.currency,
  });

  it('accepts the charge our initiate made for this link', () => {
    expect(chargePaysLink(link, facts(charge()))).toBe(true);
  });

  it('falls back to the reference when metadata is missing', () => {
    expect(chargePaysLink(link, facts(charge({ metadata: null })))).toBe(true);
  });

  it.each([
    ['another link', { metadata: { paymentLinkId: otherLinkId } }],
    [
      'an order, with no link on it',
      { reference: 'ORD-000169-d7d55cac541b', metadata: { orderId: 'o-1' } },
    ],
    ['less than the link asks for', { amount: 100 * 100 }],
    ['another currency', { currency: 'USD' }],
  ])('refuses a charge for %s', (_label, overrides) => {
    expect(chargePaysLink(link, facts(charge(overrides)))).toBe(false);
  });
});

describe('Paystack payment-link confirmation', () => {
  let paymentLinks: {
    getByIdFromToken: jest.Mock;
    getByIdRaw: jest.Mock;
    recordPayment: jest.Mock;
  };
  let paystack: {
    verifyTransaction: jest.Mock;
    assertPaidToCompany: jest.Mock;
    validateWebhookForStore: jest.Mock;
  };

  beforeEach(() => {
    paymentLinks = {
      getByIdFromToken: jest.fn().mockResolvedValue(link),
      getByIdRaw: jest.fn().mockResolvedValue(link),
      recordPayment: jest.fn(),
    };
    paystack = {
      verifyTransaction: jest.fn(),
      assertPaidToCompany: jest.fn().mockResolvedValue(undefined),
      validateWebhookForStore: jest.fn().mockResolvedValue(true),
    };
  });

  // Shared by the verify page and the Paystack webhook router.
  describe('confirmPaystackPayment', () => {
    let service: PaymentLinksService;
    let recordPayment: jest.SpyInstance;

    beforeEach(() => {
      service = new PaymentLinksService(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        paystack as any,
      );
      recordPayment = jest
        .spyOn(service, 'recordPayment')
        .mockResolvedValue(undefined);
    });

    const confirm = (data: ReturnType<typeof charge>) => {
      // Same mapping as PaystackService.verifyTransaction.
      paystack.verifyTransaction.mockResolvedValue({
        verified: data.status === 'success',
        reference: data.reference,
        amount: data.amount / 100,
        currency: data.currency,
        paidAt: data.paid_at,
        raw: data,
      });
      return service.confirmPaystackPayment(
        link as any,
        data.reference,
        'verify',
      );
    };

    it("asks Paystack with the link's own store credentials", async () => {
      await confirm(charge());

      expect(paystack.verifyTransaction).toHaveBeenCalledWith(
        'company-1',
        'store-1',
        charge().reference,
      );
    });

    it('records the payment our initiate made', async () => {
      await confirm(charge());

      expect(paystack.assertPaidToCompany).toHaveBeenCalledWith(
        'company-1',
        expect.objectContaining({ reference: charge().reference }),
      );
      expect(recordPayment).toHaveBeenCalledWith(
        expect.objectContaining({
          linkId: link.id,
          providerRef: charge().reference,
          amountMinor: link.amountMinor,
        }),
      );
    });

    it('records nothing while the charge is unpaid', async () => {
      await confirm(charge({ status: 'abandoned' }));

      expect(recordPayment).not.toHaveBeenCalled();
    });

    it("refuses another store's charge", async () => {
      paystack.assertPaidToCompany.mockRejectedValue(
        new BadRequestException('This payment was not made to this store.'),
      );

      await expect(confirm(charge())).rejects.toThrow(
        'This payment was not made to this store.',
      );
      expect(recordPayment).not.toHaveBeenCalled();
    });

    it("refuses a charge that wasn't made for this link", async () => {
      await expect(
        confirm(charge({ metadata: { paymentLinkId: otherLinkId } })),
      ).rejects.toThrow('This payment is not for this link.');
      expect(recordPayment).not.toHaveBeenCalled();
    });
  });

  it('the verify page confirms through the shared check', async () => {
    const confirmPaystackPayment = jest.fn().mockResolvedValue({});
    const controller = new StorefrontPaymentLinksController(
      { ...paymentLinks, confirmPaystackPayment } as any,
      paystack as any,
      {} as any,
    );

    await controller.verifyPayment(link.token, charge().reference);

    expect(confirmPaystackPayment).toHaveBeenCalledWith(
      link,
      charge().reference,
      'verify',
    );
  });

  describe('webhook', () => {
    const deliver = (data: ReturnType<typeof charge>) => {
      const controller = new PaymentLinksWebhookController(
        paymentLinks as any,
        paystack as any,
        {} as any,
      );
      const body = { event: 'charge.success', id: 1, data };
      return controller.handleWebhook(
        { rawBody: Buffer.from(JSON.stringify(body)) },
        'signature',
      );
    };

    it('records the payment our initiate made', async () => {
      await expect(deliver(charge())).resolves.toEqual({ received: true });

      expect(paymentLinks.recordPayment).toHaveBeenCalledTimes(1);
    });

    it("acknowledges but doesn't record another store's charge", async () => {
      paystack.assertPaidToCompany.mockRejectedValue(
        new BadRequestException('This payment was not made to this store.'),
      );

      await expect(deliver(charge())).resolves.toEqual({ received: true });
      expect(paymentLinks.recordPayment).not.toHaveBeenCalled();
    });

    it("acknowledges but doesn't record an underpaid charge", async () => {
      await expect(deliver(charge({ amount: 100 * 100 }))).resolves.toEqual({
        received: true,
      });
      expect(paymentLinks.recordPayment).not.toHaveBeenCalled();
    });
  });
});
