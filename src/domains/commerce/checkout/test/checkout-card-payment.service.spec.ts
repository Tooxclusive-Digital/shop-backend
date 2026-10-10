import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  attemptReference,
  CheckoutCardPaymentService,
} from '../checkout-card-payment.service';
import { PaystackTransactionNotFoundException } from 'src/domains/billing/payment/services/paystack.service';

// nanoid ships ESM only, which Jest's CommonJS transform can't load.
jest.mock('nanoid', () => ({ nanoid: () => 'testref1' }));

const ATTEMPT_ID = '01a100aa-0aba-7744-aaf8-d7d55cac541b';
const OTHER_ORDER = '01a100aa-0aba-7744-9f31-0c2e6b1a7d40';

// A drizzle query chain whose execute() answers from a queue, in call order.
function queryChain(answers: unknown[][] = []) {
  const q: any = { answers };
  for (const m of [
    'select',
    'from',
    'where',
    'for',
    'orderBy',
    'limit',
    'innerJoin',
    'update',
    'set',
    'insert',
    'values',
  ]) {
    q[m] = jest.fn(() => q);
  }
  q.execute = jest.fn(async () => q.answers.shift() ?? []);
  return q;
}

const attempt = (overrides: Record<string, any> = {}) => ({
  id: ATTEMPT_ID,
  companyId: 'company-1',
  storeId: 'store-1',
  checkoutId: 'checkout-1',
  provider: 'paystack',
  reference: attemptReference(ATTEMPT_ID),
  accessCode: 'ac_1',
  amountMinor: 2_500_000,
  currency: 'NGN',
  status: 'open',
  orderId: null,
  paidAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

// What PaystackService.verifyTransaction returns for this attempt, paid.
const paidCharge = (overrides: Record<string, any> = {}) => ({
  verified: true,
  status: 'success',
  reference: attemptReference(ATTEMPT_ID),
  amount: 25_000,
  currency: 'NGN',
  paidAt: '2026-10-03T19:00:00.000Z',
  channel: 'card',
  gatewayResponse: 'Approved',
  customer: { email: 'shopper@example.com' },
  authorization: null,
  split: {
    platformFeeMinor: 25_000,
    gatewayFeeMinor: 47_500,
    merchantSettledMinor: 2_427_500,
    settlementModel: 'subaccount',
  },
  raw: {
    metadata: { checkoutId: 'checkout-1', attemptId: ATTEMPT_ID },
    subaccount: { subaccount_code: 'ACCT_mine' },
  },
  ...overrides,
});

describe('CheckoutCardPaymentService', () => {
  let db: any;
  let tx: any;
  let checkout: { assertCardPayableInTx: jest.Mock; complete: jest.Mock };
  let paystack: {
    initializeTransaction: jest.Mock;
    verifyTransaction: jest.Mock;
    assertPaidToCompany: jest.Mock;
  };
  let payment: { finalizeGatewayPaymentForOrder: jest.Mock };
  let notifications: { create: jest.Mock };
  let orderPaidAdmin: { sendOrderPaidAdminEmail: jest.Mock };
  let subaccounts: { usesSubaccount: jest.Mock };
  let stripe: {
    createCheckoutSession: jest.Mock;
    retrieveCheckoutSession: jest.Mock;
  };
  let rates: { getChargeRate: jest.Mock };
  let wallet: { creditSale: jest.Mock };
  let service: CheckoutCardPaymentService;

  beforeEach(() => {
    tx = queryChain();
    db = queryChain();
    db.transaction = jest.fn(async (cb: (t: any) => unknown) => cb(tx));

    checkout = {
      assertCardPayableInTx: jest.fn().mockResolvedValue({
        totalMinor: 2_500_000,
      }),
      // Creates the order, as complete() does for a paid checkout.
      complete: jest.fn(async (_c, _co, _dto, _u, _ip, options) => {
        await options.paid.onOrderCreated(tx, { id: 'order-1' });
        return { id: 'order-1', shortfalls: [] };
      }),
    };
    paystack = {
      initializeTransaction: jest.fn().mockResolvedValue({
        data: { accessCode: 'ac_new', authorizationUrl: 'https://pay' },
      }),
      verifyTransaction: jest.fn().mockResolvedValue(paidCharge()),
      assertPaidToCompany: jest.fn().mockResolvedValue(undefined),
    };
    payment = {
      finalizeGatewayPaymentForOrder: jest.fn().mockResolvedValue({
        paymentId: 'payment-1',
        alreadyProcessed: false,
        orderFullyPaid: true,
      }),
    };
    notifications = { create: jest.fn().mockResolvedValue({}) };
    subaccounts = { usesSubaccount: jest.fn().mockResolvedValue(true) };
    stripe = {
      createCheckoutSession: jest.fn().mockResolvedValue({
        id: 'cs_new',
        url: 'https://checkout.stripe.com/c/cs_new',
        state: 'open',
      }),
      retrieveCheckoutSession: jest.fn(),
    };
    wallet = { creditSale: jest.fn().mockResolvedValue(undefined) };
    rates = {
      getChargeRate: jest
        .fn()
        .mockResolvedValue({ rate: 0.0006, updatedAt: new Date() }),
    };
    orderPaidAdmin = {
      sendOrderPaidAdminEmail: jest.fn().mockResolvedValue(undefined),
    };

    service = new CheckoutCardPaymentService(
      db,
      checkout as any,
      paystack as any,
      payment as any,
      notifications as any,
      orderPaidAdmin as any,
      subaccounts as any,
      stripe as any,
      rates as any,
      wallet as any,
      {
        // The store's email list: just the store's own address here.
        storeEmailRecipients: jest.fn().mockResolvedValue(['owner@shop.ng']),
      } as any,
    );
  });

  it('makes a Paystack-safe reference from the attempt id', () => {
    expect(attemptReference(ATTEMPT_ID)).toBe('CHK-d7d55cac541b');
  });

  describe('start', () => {
    const checkoutRow = {
      id: 'checkout-1',
      currency: 'NGN',
      email: 'shopper@example.com',
    };

    it('charges the checkout total, set by the server, and keeps the access code', async () => {
      tx.answers.push([checkoutRow], []); // the checkout; no open attempt

      const started = await service.start(
        'company-1',
        'store-1',
        'checkout-1',
        {
          email: 'shopper@example.com',
        },
      );

      const init = paystack.initializeTransaction.mock.calls[0][0];
      expect(init).toMatchObject({
        companyId: 'company-1',
        storeId: 'store-1',
        email: 'shopper@example.com',
        amount: 25_000,
        currency: 'NGN',
        metadata: { checkoutId: 'checkout-1' },
      });
      expect(init.reference).toMatch(/^CHK-[0-9a-f]{12}$/);
      expect(init.metadata.attemptId).toBeDefined();
      expect(started).toEqual({
        reference: init.reference,
        accessCode: 'ac_new',
      });
      expect(tx.values).toHaveBeenCalledWith(
        expect.objectContaining({
          checkoutId: 'checkout-1',
          reference: init.reference,
          amountMinor: 2_500_000,
        }),
      );
      expect(tx.set).toHaveBeenCalledWith({ accessCode: 'ac_new' });
    });

    const startedAt = new Date('2026-10-03T12:00:00Z');
    const payoutChanged = (changedAt: Date | null) => [{ changedAt }];

    it('reopens the open payment when the total is unchanged, without asking Paystack again', async () => {
      tx.answers.push(
        [checkoutRow],
        [attempt({ createdAt: startedAt })],
        payoutChanged(new Date('2026-09-01T00:00:00Z')),
      );

      await expect(
        service.start('company-1', 'store-1', 'checkout-1', {}),
      ).resolves.toEqual({
        reference: 'CHK-d7d55cac541b',
        accessCode: 'ac_1',
      });
      expect(paystack.initializeTransaction).not.toHaveBeenCalled();
    });

    it('starts afresh when the payout account changed after that payment began, so the money reaches the new bank', async () => {
      tx.answers.push(
        [checkoutRow],
        [attempt({ createdAt: startedAt })],
        payoutChanged(new Date('2026-10-03T13:00:00Z')),
      );

      await service.start('company-1', 'store-1', 'checkout-1', {});

      expect(tx.set).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'superseded' }),
      );
      expect(paystack.initializeTransaction).toHaveBeenCalledTimes(1);
    });

    it("doesn't reopen a payment for a store that has stopped payouts", async () => {
      tx.answers.push([checkoutRow], [attempt({ createdAt: startedAt })], []);

      await service.start('company-1', 'store-1', 'checkout-1', {});

      expect(paystack.initializeTransaction).toHaveBeenCalledTimes(1);
    });

    it('reopens for an own-keys merchant, who has no payout account here', async () => {
      subaccounts.usesSubaccount.mockResolvedValue(false);
      tx.answers.push([checkoutRow], [attempt({ createdAt: startedAt })], []);

      await service.start('company-1', 'store-1', 'checkout-1', {});

      expect(paystack.initializeTransaction).not.toHaveBeenCalled();
    });

    it('replaces the open payment when the cart total changed', async () => {
      tx.answers.push([checkoutRow], [attempt({ amountMinor: 1_000_000 })]);

      await service.start('company-1', 'store-1', 'checkout-1', {});

      expect(tx.set).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'superseded' }),
      );
      expect(paystack.initializeTransaction).toHaveBeenCalledTimes(1);
    });

    it('needs an email address', async () => {
      tx.answers.push([{ ...checkoutRow, email: null }]);

      await expect(
        service.start('company-1', 'store-1', 'checkout-1', {}),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(paystack.initializeTransaction).not.toHaveBeenCalled();
    });

    it('takes no money for a checkout the order could not be made from', async () => {
      tx.answers.push([checkoutRow]);
      checkout.assertCardPayableInTx.mockRejectedValue(
        new BadRequestException(
          'Some items in your cart are no longer in stock.',
        ),
      );

      await expect(
        service.start('company-1', 'store-1', 'checkout-1', {}),
      ).rejects.toThrow('no longer in stock');
      expect(paystack.initializeTransaction).not.toHaveBeenCalled();
    });
  });

  describe('confirm', () => {
    const checkoutAt = (
      total: string,
      convertedOrderId: string | null = null,
    ) => db.answers.push([{ total, convertedOrderId }]);

    it('creates the order once Paystack confirms the money, then records the payment', async () => {
      checkoutAt('25000.00');
      db.answers.push([], [{ storeEmail: 'owner@shop.ng', name: 'Shop' }]); // attempt update; store

      await expect(service.confirm(attempt() as any)).resolves.toEqual({
        state: 'paid',
        orderId: 'order-1',
      });

      expect(paystack.verifyTransaction).toHaveBeenCalledWith(
        'company-1',
        'store-1',
        'CHK-d7d55cac541b',
      );
      expect(checkout.complete).toHaveBeenCalledWith(
        'company-1',
        'checkout-1',
        expect.objectContaining({
          paymentMethodType: 'gateway',
          paymentProvider: 'paystack',
        }),
        undefined,
        undefined,
        expect.objectContaining({ paid: expect.any(Object) }),
      );
      // The order is linked to the attempt inside the order's own transaction.
      expect(tx.set).toHaveBeenCalledWith(
        expect.objectContaining({ orderId: 'order-1' }),
      );
      expect(payment.finalizeGatewayPaymentForOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: 'order-1',
          providerRef: 'CHK-d7d55cac541b',
          amountMinor: 2_500_000,
          merchantSettledMinor: 2_427_500,
        }),
      );
      expect(db.set).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'paid', orderId: 'order-1' }),
      );
      expect(orderPaidAdmin.sendOrderPaidAdminEmail).toHaveBeenCalledTimes(1);
      // The merchant was paid by Paystack directly; nothing is owed.
      expect(wallet.creditSale).not.toHaveBeenCalled();
    });

    it("doesn't email the merchant again for a payment already recorded", async () => {
      checkoutAt('25000.00');
      payment.finalizeGatewayPaymentForOrder.mockResolvedValue({
        alreadyProcessed: true,
      });

      await service.confirm(attempt() as any);

      expect(orderPaidAdmin.sendOrderPaidAdminEmail).not.toHaveBeenCalled();
    });

    it('tells the merchant when a paid order is short of stock', async () => {
      checkoutAt('25000.00');
      db.answers.push([], [{ storeEmail: null }]);
      checkout.complete.mockImplementation(async (...args: any[]) => {
        await args[5].paid.onOrderCreated(tx, { id: 'order-1' });
        return {
          id: 'order-1',
          shortfalls: [{ variantId: 'variant-1', quantity: 1 }],
        };
      });

      await service.confirm(attempt() as any);

      expect(notifications.create).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'stock_oversold' }),
      );
    });

    it('returns an attempt that already produced its order without asking Paystack', async () => {
      await expect(
        service.confirm(attempt({ status: 'paid', orderId: 'order-1' }) as any),
      ).resolves.toEqual({ state: 'paid', orderId: 'order-1' });
      expect(paystack.verifyTransaction).not.toHaveBeenCalled();
    });

    it.each([
      [
        'Paystack has no transaction yet',
        () => {
          paystack.verifyTransaction.mockRejectedValue(
            new PaystackTransactionNotFoundException('not found'),
          );
        },
      ],
      [
        'the shopper abandoned it',
        () => {
          paystack.verifyTransaction.mockResolvedValue(
            paidCharge({ verified: false, status: 'abandoned' }),
          );
        },
      ],
    ])('is still pending when %s', async (_label, arrange) => {
      arrange();

      await expect(service.confirm(attempt() as any)).resolves.toEqual({
        state: 'pending',
      });
      expect(checkout.complete).not.toHaveBeenCalled();
    });

    it('reports a declined card', async () => {
      paystack.verifyTransaction.mockResolvedValue(
        paidCharge({
          verified: false,
          status: 'failed',
          gatewayResponse: 'Declined',
        }),
      );

      await expect(service.confirm(attempt() as any)).resolves.toEqual({
        state: 'failed',
        message: 'Declined',
      });
    });

    it.each([
      [
        'made for another attempt',
        {
          raw: {
            metadata: { checkoutId: 'checkout-1', attemptId: OTHER_ORDER },
          },
        },
      ],
      ['for a different amount', { amount: 100 }],
      ['in another currency', { currency: 'USD' }],
    ])('refuses a charge %s', async (_label, overrides) => {
      paystack.verifyTransaction.mockResolvedValue(paidCharge(overrides));

      await expect(service.confirm(attempt() as any)).rejects.toThrow(
        'This payment does not match the checkout.',
      );
      expect(checkout.complete).not.toHaveBeenCalled();
    });

    it("refuses a charge paid to another store's subaccount", async () => {
      paystack.assertPaidToCompany.mockRejectedValue(
        new BadRequestException('This payment was not made to this store.'),
      );

      await expect(service.confirm(attempt() as any)).rejects.toThrow(
        'This payment was not made to this store.',
      );
      expect(checkout.complete).not.toHaveBeenCalled();
    });

    it('treats a second payment for an already ordered checkout as a duplicate to refund', async () => {
      checkoutAt('25000.00', OTHER_ORDER);

      await expect(service.confirm(attempt() as any)).resolves.toEqual({
        state: 'paid',
        orderId: OTHER_ORDER,
      });
      expect(checkout.complete).not.toHaveBeenCalled();
      expect(payment.finalizeGatewayPaymentForOrder).not.toHaveBeenCalled();
      expect(db.set).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'duplicate', orderId: OTHER_ORDER }),
      );
      expect(notifications.create).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'payment_received',
          title: 'Duplicate card payment — refund needed',
        }),
      );
    });

    it('catches a duplicate that raced another payment to the order', async () => {
      checkoutAt('25000.00');
      // Another attempt created the order between our check and complete().
      checkout.complete.mockResolvedValue({ id: OTHER_ORDER, shortfalls: [] });
      db.answers.push([{ orderId: null }]);

      await expect(service.confirm(attempt() as any)).resolves.toEqual({
        state: 'paid',
        orderId: OTHER_ORDER,
      });
      expect(payment.finalizeGatewayPaymentForOrder).not.toHaveBeenCalled();
    });

    it('finishes recording when this same payment created the order a moment ago', async () => {
      checkoutAt('25000.00');
      checkout.complete.mockResolvedValue({ id: 'order-1', shortfalls: [] });
      db.answers.push([{ orderId: 'order-1' }]);

      await expect(service.confirm(attempt() as any)).resolves.toEqual({
        state: 'paid',
        orderId: 'order-1',
      });
      expect(payment.finalizeGatewayPaymentForOrder).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['the cart total changed after it started', attempt(), '30000.00'],
      [
        'a newer payment replaced it',
        attempt({ status: 'superseded' }),
        '25000.00',
      ],
    ])(
      'holds a payment for review when %s, rather than guess the order',
      async (_label, paidAttempt, checkoutTotal) => {
        checkoutAt(checkoutTotal);

        await expect(service.confirm(paidAttempt as any)).resolves.toEqual({
          state: 'received',
        });
        expect(checkout.complete).not.toHaveBeenCalled();
        expect(db.set).toHaveBeenCalledWith(
          expect.objectContaining({ status: 'needs_review' }),
        );
        expect(notifications.create).toHaveBeenCalledWith(
          expect.objectContaining({
            title: 'Card payment needs your attention',
          }),
        );
      },
    );

    it("holds a payment for review when the order can't be created", async () => {
      checkoutAt('25000.00');
      checkout.complete.mockRejectedValue(
        new BadRequestException('Pickup location not found'),
      );

      await expect(service.confirm(attempt() as any)).resolves.toEqual({
        state: 'received',
      });
    });
  });

  describe('status', () => {
    it("only answers for a payment on this store's checkout", async () => {
      db.answers.push([]);

      await expect(
        service.status('company-1', 'store-1', 'checkout-1', 'CHK-x'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('confirms the payment it finds', async () => {
      db.answers.push([attempt({ status: 'paid', orderId: 'order-1' })]);

      await expect(
        service.status(
          'company-1',
          'store-1',
          'checkout-1',
          'CHK-d7d55cac541b',
        ),
      ).resolves.toEqual({ state: 'paid', orderId: 'order-1' });
    });
  });

  describe('Stripe (paying SalesCenta in another currency)', () => {
    const checkoutRow = {
      id: 'checkout-1',
      storeId: 'store-1',
      currency: 'NGN',
      email: 'shopper@example.com',
      subtotal: '25000.00',
      shippingTotal: '0',
      discountTotal: '0',
      taxTotal: '0',
      total: '25000.00',
    };
    const returnUrl = 'https://shop.example/checkout/checkout-1';

    it('charges the converted total, set by the server, and locks the naira total and rate', async () => {
      tx.answers.push(
        [checkoutRow],
        [{ supportedCurrencies: ['GBP'] }], // the store's currencies
        [{ unitPrice: '25000.00', quantity: 1 }], // the checkout's lines
        [], // no open attempt
        [], // supersede
        [], // insert
        [{ name: 'Shop' }],
      );

      const started = await service.startStripe(
        'company-1',
        'store-1',
        'checkout-1',
        { currency: 'gbp', returnUrl },
      );

      expect(rates.getChargeRate).toHaveBeenCalledWith('NGN', ['GBP'], 'GBP');
      const session = stripe.createCheckoutSession.mock.calls[0][0];
      // ₦25,000 × 0.0006 = £15.00, +30p, ending in .99: £15.99
      expect(session).toMatchObject({
        amountMinor: 1599,
        currency: 'GBP',
        customerEmail: 'shopper@example.com',
        productName: 'Order from Shop',
        cancelUrl: returnUrl,
        metadata: { checkoutId: 'checkout-1', storeId: 'store-1' },
      });
      expect(session.successUrl).toMatch(
        /^https:\/\/shop\.example\/checkout\/checkout-1\?reference=CHK-[0-9a-f]{12}$/,
      );
      expect(tx.values).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: 'stripe',
          amountMinor: 1599,
          currency: 'GBP',
          storeAmountMinor: 2_500_000,
          storeCurrency: 'NGN',
          fxRate: '0.0006',
        }),
      );
      expect(tx.set).toHaveBeenCalledWith({ accessCode: 'cs_new' });
      expect(started.url).toBe('https://checkout.stripe.com/c/cs_new');
      expect(started.reference).toMatch(/^CHK-[0-9a-f]{12}$/);
    });

    it("refuses the store's own currency", async () => {
      tx.answers.push([checkoutRow]);
      await expect(
        service.startStripe('company-1', 'store-1', 'checkout-1', {
          currency: 'NGN',
          returnUrl,
        }),
      ).rejects.toThrow(BadRequestException);
      expect(stripe.createCheckoutSession).not.toHaveBeenCalled();
    });

    it("refuses a currency the store doesn't offer, or has no usable rate for", async () => {
      rates.getChargeRate.mockResolvedValue(null);
      tx.answers.push([checkoutRow], [{ supportedCurrencies: [] }]);
      await expect(
        service.startStripe('company-1', 'store-1', 'checkout-1', {
          currency: 'USD',
          returnUrl,
        }),
      ).rejects.toThrow("Paying in USD isn't available for this store");
      expect(stripe.createCheckoutSession).not.toHaveBeenCalled();
    });

    it('sends the shopper back to the Stripe page they already have', async () => {
      stripe.retrieveCheckoutSession.mockResolvedValue({
        state: 'open',
        url: 'https://checkout.stripe.com/c/cs_old',
      });
      tx.answers.push(
        [checkoutRow],
        [{ supportedCurrencies: ['GBP'] }],
        [{ unitPrice: '25000.00', quantity: 1 }],
        [
          attempt({
            provider: 'stripe',
            reference: 'CHK-old',
            accessCode: 'cs_old',
            currency: 'GBP',
            amountMinor: 1599,
            storeAmountMinor: 2_500_000,
          }),
        ],
      );

      await expect(
        service.startStripe('company-1', 'store-1', 'checkout-1', {
          currency: 'GBP',
          returnUrl,
        }),
      ).resolves.toEqual({
        reference: 'CHK-old',
        url: 'https://checkout.stripe.com/c/cs_old',
      });
      expect(stripe.createCheckoutSession).not.toHaveBeenCalled();
    });

    const stripeAttempt = () =>
      attempt({
        provider: 'stripe',
        accessCode: 'cs_1',
        amountMinor: 1500,
        currency: 'GBP',
        storeAmountMinor: 2_500_000,
        storeCurrency: 'NGN',
        fxRate: '0.0006',
      });
    const paidSession = (overrides: Record<string, any> = {}) => ({
      id: 'cs_1',
      url: null,
      state: 'paid',
      amountMinor: 1500,
      currency: 'GBP',
      paymentIntentId: 'pi_1',
      paidAt: '2026-10-05T19:00:00.000Z',
      metadata: { checkoutId: 'checkout-1', attemptId: ATTEMPT_ID },
      raw: {},
      ...overrides,
    });

    it('creates the order once Stripe has the money, recorded in naira', async () => {
      stripe.retrieveCheckoutSession.mockResolvedValue(paidSession());
      db.answers.push(
        [{ total: '25000.00', convertedOrderId: null }],
        [],
        [{ storeEmail: 'owner@shop.ng', name: 'Shop' }],
      );

      await expect(service.confirm(stripeAttempt() as any)).resolves.toEqual({
        state: 'paid',
        orderId: 'order-1',
      });

      expect(paystack.verifyTransaction).not.toHaveBeenCalled();
      expect(stripe.retrieveCheckoutSession).toHaveBeenCalledWith('cs_1');
      expect(checkout.complete).toHaveBeenCalledWith(
        'company-1',
        'checkout-1',
        expect.objectContaining({ paymentProvider: 'stripe' }),
        undefined,
        undefined,
        expect.objectContaining({ paid: expect.any(Object) }),
      );
      expect(payment.finalizeGatewayPaymentForOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: 'stripe',
          amountMinor: 2_500_000,
          currency: 'NGN',
          settlementModel: 'platform_seller',
          platformFeeMinor: null,
          meta: expect.objectContaining({
            charged: { currency: 'GBP', amountMinor: 1500, fxRate: '0.0006' },
            stripe: { sessionId: 'cs_1', paymentIntentId: 'pi_1' },
          }),
        }),
      );
      expect(orderPaidAdmin.sendOrderPaidAdminEmail).toHaveBeenCalledWith(
        expect.objectContaining({ amount: 25_000, currency: 'NGN' }),
      );
      // SalesCenta now owes the merchant their naira sale.
      expect(wallet.creditSale).toHaveBeenCalledWith({
        companyId: 'company-1',
        storeId: 'store-1',
        orderId: 'order-1',
        paymentId: 'payment-1',
        amountMinor: 2_500_000,
        currency: 'NGN',
      });
    });

    it('waits while the Stripe page is still open', async () => {
      stripe.retrieveCheckoutSession.mockResolvedValue(
        paidSession({ state: 'open' }),
      );
      await expect(service.confirm(stripeAttempt() as any)).resolves.toEqual({
        state: 'pending',
      });
      expect(checkout.complete).not.toHaveBeenCalled();
    });

    it('reports a Stripe page that expired unpaid', async () => {
      stripe.retrieveCheckoutSession.mockResolvedValue(
        paidSession({ state: 'expired' }),
      );
      await expect(service.confirm(stripeAttempt() as any)).resolves.toEqual({
        state: 'failed',
        message: 'The payment page expired before it was paid',
      });
    });

    it('refuses a Stripe charge for a different amount', async () => {
      stripe.retrieveCheckoutSession.mockResolvedValue(
        paidSession({ amountMinor: 1400 }),
      );
      await expect(service.confirm(stripeAttempt() as any)).rejects.toThrow(
        BadRequestException,
      );
      expect(checkout.complete).not.toHaveBeenCalled();
    });
  });
});
