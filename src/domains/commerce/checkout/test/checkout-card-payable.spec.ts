/// <reference types="jest" />
import { BadRequestException } from '@nestjs/common';
import { CheckoutService } from '../checkout.service';

// nanoid ships ESM only, which Jest's CommonJS transform can't load.
jest.mock('nanoid', () => ({ nanoid: () => 'testref1' }));

// These touch a handful of collaborators, so each runs on a bare stand-in
// rather than a fully wired CheckoutService.
const proto = CheckoutService.prototype as any;

describe('CheckoutService.complete for card payments', () => {
  it('refuses to create a Paystack card order up front', async () => {
    const self = { assertSubscriptionUsableOrThrow: jest.fn() };

    await expect(
      proto.complete.call(self, 'company-1', 'checkout-1', {
        paymentMethodType: 'gateway',
        paymentProvider: 'paystack',
      }),
    ).rejects.toThrow('the order is created once the payment is confirmed');
    expect(self.assertSubscriptionUsableOrThrow).not.toHaveBeenCalled();
  });
});

describe('CheckoutService.reserveStockInTx', () => {
  const effects = [
    { variantId: 'in-stock', quantity: 1 },
    { variantId: 'sold-out', quantity: 2 },
  ];

  const standIn = () => ({
    stock: {
      reserveInTx: jest.fn(async (...args: any[]) => {
        if (args[4] === 'sold-out') {
          throw new BadRequestException(
            'Insufficient sellable stock to reserve.',
          );
        }
      }),
    },
  });

  it('refuses an unpaid order that is short of stock', async () => {
    await expect(
      proto.reserveStockInTx.call(
        standIn(),
        {},
        'company-1',
        'order-1',
        'location-1',
        effects,
        new Date(),
        false,
      ),
    ).rejects.toThrow('Insufficient sellable stock');
  });

  it('keeps going for a paid order and reports what it could not reserve', async () => {
    const self = standIn();

    await expect(
      proto.reserveStockInTx.call(
        self,
        {},
        'company-1',
        'order-1',
        'location-1',
        effects,
        null,
        true,
      ),
    ).resolves.toEqual([{ variantId: 'sold-out', quantity: 2 }]);
    expect(self.stock.reserveInTx).toHaveBeenCalledTimes(2);
    // A paid order's reservation never expires.
    expect(self.stock.reserveInTx.mock.calls[0][6]).toBeNull();
  });

  it('still fails a paid order on anything other than a stock shortfall', async () => {
    const self = {
      stock: { reserveInTx: jest.fn().mockRejectedValue(new Error('db down')) },
    };

    await expect(
      proto.reserveStockInTx.call(
        self,
        {},
        'company-1',
        'order-1',
        'location-1',
        effects,
        null,
        true,
      ),
    ).rejects.toThrow('db down');
  });
});

describe('CheckoutService.assertCardPayableInTx', () => {
  const checkout = {
    id: 'checkout-1',
    status: 'open',
    expiresAt: new Date(Date.now() + 60_000),
    total: '25000.00',
  };

  // Answers: the checkout's items, then the stock rows at its location.
  const standIn = (stockRows: { variantId: string; sellable: number }[]) => {
    const answers: unknown[][] = [[{ id: 'item-1' }], stockRows];
    const tx: any = {};
    for (const m of ['select', 'from', 'where']) tx[m] = jest.fn(() => tx);
    tx.execute = jest.fn(async () => answers.shift() ?? []);

    const self = {
      assertMutableStatusOrThrow: proto.assertMutableStatusOrThrow,
      assertNotExpiredOrThrow: proto.assertNotExpiredOrThrow,
      assertSubscriptionUsableOrThrow: jest.fn(),
      assertDeliveryReady: jest.fn(),
      resolveOriginInTx: jest.fn().mockResolvedValue('location-1'),
      stockEffectsInTx: jest.fn().mockResolvedValue([
        { variantId: 'variant-1', quantity: 1 },
        // A bundle component of the same variant adds to what's needed.
        { variantId: 'variant-1', quantity: 2 },
      ]),
      toMinor: proto.toMinor,
    };
    return { self, tx };
  };

  it('passes with enough sellable stock and gives the total in kobo', async () => {
    const { self, tx } = standIn([{ variantId: 'variant-1', sellable: 3 }]);

    await expect(
      proto.assertCardPayableInTx.call(self, tx, 'company-1', checkout),
    ).resolves.toEqual({ totalMinor: 2_500_000 });
  });

  it('refuses before any money moves when stock is short', async () => {
    const { self, tx } = standIn([{ variantId: 'variant-1', sellable: 2 }]);

    await expect(
      proto.assertCardPayableInTx.call(self, tx, 'company-1', checkout),
    ).rejects.toThrow(BadRequestException);
  });

  it('refuses an expired checkout', async () => {
    const { self, tx } = standIn([{ variantId: 'variant-1', sellable: 3 }]);

    await expect(
      proto.assertCardPayableInTx.call(self, tx, 'company-1', {
        ...checkout,
        expiresAt: new Date(Date.now() - 60_000),
      }),
    ).rejects.toThrow('Checkout has expired');
  });
});
