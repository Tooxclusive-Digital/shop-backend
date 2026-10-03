import { BadRequestException } from '@nestjs/common';
import {
  checkoutMetadata,
  PaystackStorefrontController,
} from '../paystack-storefront.controller';

// The storefront forwards whatever the browser sends, so a shopper controls
// this body completely.
describe('PaystackStorefrontController.initialize', () => {
  let paystack: { initializeTransaction: jest.Mock };
  let controller: PaystackStorefrontController;

  beforeEach(() => {
    paystack = { initializeTransaction: jest.fn().mockResolvedValue({}) };
    controller = new PaystackStorefrontController(paystack as any);
  });

  const initialize = (overrides: Record<string, any> = {}) =>
    controller.initialize('company-1', 'store-1', {
      email: 'shopper@example.com',
      amount: 100,
      reference: 'ORD-000169',
      metadata: { orderId: 'order-1', orderNumber: 'ORD-000169' },
      ...overrides,
    });

  it("keeps the checkout's own metadata", async () => {
    await initialize();

    expect(paystack.initializeTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: { orderId: 'order-1', orderNumber: 'ORD-000169' },
      }),
    );
  });

  it('strips the keys that would pass it off as a plan or payment-link payment', async () => {
    await initialize({
      metadata: {
        orderId: 'order-1',
        type: 'subscription_payment',
        companyId: 'company-1',
        planId: 'plan-enterprise',
        planName: 'Enterprise',
        billingCycle: 'annual',
        paymentLinkId: 'link-1',
        paymentLinkToken: 'tok_1',
        paymentLinkTitle: 'Invoice',
      },
    });

    expect(paystack.initializeTransaction.mock.calls[0][0].metadata).toEqual({
      orderId: 'order-1',
    });
  });

  it('refuses a payment-link reference', async () => {
    await expect(
      initialize({ reference: 'pl_01a100aa-0aba-7744-aaf8-d7d55cac541b_x' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(paystack.initializeTransaction).not.toHaveBeenCalled();
  });

  it('drops metadata that is not an object', () => {
    expect(checkoutMetadata('type=subscription_payment')).toBeUndefined();
    expect(checkoutMetadata(['type'])).toBeUndefined();
    expect(checkoutMetadata(null)).toBeUndefined();
  });
});
