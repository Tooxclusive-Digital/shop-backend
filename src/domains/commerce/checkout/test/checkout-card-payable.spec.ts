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
  // The plan: what the shipping location holds, and what's gathered
  // from another location.
  const plan = (short: { variantId: string; quantity: number }[] = []) => ({
    holds: [
      { locationId: 'location-1', variantId: 'in-stock', quantity: 1 },
      { locationId: 'location-2', variantId: 'sold-out', quantity: 2 },
    ],
    short,
  });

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

  it('holds each line where the plan says', async () => {
    const self = {
      stock: { reserveInTx: jest.fn().mockResolvedValue(undefined) },
    };
    await expect(
      proto.reserveStockInTx.call(
        self,
        {},
        'company-1',
        'order-1',
        plan(),
        null,
        false,
      ),
    ).resolves.toEqual([]);
    expect(
      self.stock.reserveInTx.mock.calls.map((c) => [c[3], c[4], c[5]]),
    ).toEqual([
      ['location-1', 'in-stock', 1],
      ['location-2', 'sold-out', 2],
    ]);
  });

  it('refuses an unpaid order that is short of stock', async () => {
    await expect(
      proto.reserveStockInTx.call(
        standIn(),
        {},
        'company-1',
        'order-1',
        plan(),
        new Date(),
        false,
      ),
    ).rejects.toThrow('Insufficient sellable stock');
  });

  it('refuses an unpaid order nowhere has the stock for, before holding any', async () => {
    const self = standIn();
    await expect(
      proto.reserveStockInTx.call(
        self,
        {},
        'company-1',
        'order-1',
        plan([{ variantId: 'gone', quantity: 1 }]),
        new Date(),
        false,
      ),
    ).rejects.toThrow('no longer in stock');
    expect(self.stock.reserveInTx).not.toHaveBeenCalled();
  });

  it('keeps going for a paid order and reports what it could not reserve', async () => {
    const self = standIn();

    await expect(
      proto.reserveStockInTx.call(
        self,
        {},
        'company-1',
        'order-1',
        plan([{ variantId: 'gone', quantity: 1 }]),
        null,
        true,
      ),
    ).resolves.toEqual([
      { variantId: 'gone', quantity: 1 },
      { variantId: 'sold-out', quantity: 2 },
    ]);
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
        plan(),
        null,
        true,
      ),
    ).rejects.toThrow('db down');
  });
});

describe('CheckoutService.assertCardPayableInTx', () => {
  const checkout = {
    id: 'checkout-1',
    storeId: 'store-1',
    channel: 'online',
    status: 'open',
    expiresAt: new Date(Date.now() + 60_000),
    total: '25000.00',
  };

  // The checkout's items come from tx; where the stock is held, from the
  // planner (what the shipping location has, the rest gathered).
  const standIn = (short: { variantId: string; quantity: number }[]) => {
    const tx: any = {};
    for (const m of ['select', 'from', 'where']) tx[m] = jest.fn(() => tx);
    tx.execute = jest.fn(async () => [{ id: 'item-1' }]);

    const self = {
      assertMutableStatusOrThrow: proto.assertMutableStatusOrThrow,
      assertNotExpiredOrThrow: proto.assertNotExpiredOrThrow,
      assertSubscriptionUsableOrThrow: jest.fn(),
      assertDeliveryReady: jest.fn(),
      resolveOriginInTx: jest.fn().mockResolvedValue('location-1'),
      stockEffectsInTx: jest.fn().mockResolvedValue([
        { variantId: 'variant-1', quantity: 1 },
        { variantId: 'variant-1', quantity: 2 },
      ]),
      holdsForInTx: proto.holdsForInTx,
      availability: {
        planHoldsAt: jest.fn().mockResolvedValue({ holds: [], short }),
      },
      toMinor: proto.toMinor,
    };
    return { self, tx };
  };

  it('passes when the stock can be held and gives the total in kobo', async () => {
    const { self, tx } = standIn([]);

    await expect(
      proto.assertCardPayableInTx.call(self, tx, 'company-1', checkout),
    ).resolves.toEqual({ totalMinor: 2_500_000 });
    // Gathered from the store's online locations, not the till's alone.
    expect(self.availability.planHoldsAt).toHaveBeenCalledWith(
      'company-1',
      'store-1',
      'location-1',
      expect.any(Array),
      tx,
      { onlyOrigin: false },
    );
  });

  it('refuses before any money moves when stock is short everywhere', async () => {
    const { self, tx } = standIn([{ variantId: 'variant-1', quantity: 1 }]);

    await expect(
      proto.assertCardPayableInTx.call(self, tx, 'company-1', checkout),
    ).rejects.toThrow(BadRequestException);
  });

  it('refuses an expired checkout', async () => {
    const { self, tx } = standIn([]);

    await expect(
      proto.assertCardPayableInTx.call(self, tx, 'company-1', {
        ...checkout,
        expiresAt: new Date(Date.now() - 60_000),
      }),
    ).rejects.toThrow('Checkout has expired');
  });
});
