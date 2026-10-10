import { BadRequestException } from '@nestjs/common';
import { BookingCheckoutService } from '../booking-checkout.service';

/**
 * Bookings are per store. A store that doesn't take them, including one
 * whose merchant turned them off, takes none online, so nothing arrives
 * that its admin wouldn't show.
 */
describe('BookingCheckoutService: store takes bookings', () => {
  const make = (storeRow: { bookingsEnabled: boolean } | undefined) => {
    const chain: Record<string, unknown> = {};
    for (const m of ['from', 'where', 'limit']) chain[m] = () => chain;
    chain.execute = async () => (storeRow ? [storeRow] : []);

    const svc = Object.create(
      BookingCheckoutService.prototype,
    ) as BookingCheckoutService;
    Object.assign(svc, {
      db: { select: () => chain },
      subscriptions: {
        getWithPlan: jest.fn().mockResolvedValue({
          status: 'trialing',
          trialEndsAt: new Date(Date.now() + 86_400_000),
          plan: { name: 'Starter' },
        }),
      },
    });
    return (
      svc as unknown as {
        assertEnabled: (c: string, s: string) => Promise<void>;
      }
    ).assertEnabled.bind(svc);
  };

  it('refuses online booking for a store that does not take bookings', async () => {
    const assertEnabled = make({ bookingsEnabled: false });

    await expect(assertEnabled('co-1', 'store-1')).rejects.toThrow(
      new BadRequestException('Online booking is not available for this store'),
    );
  });

  it('allows it for a store that takes bookings', async () => {
    const assertEnabled = make({ bookingsEnabled: true });

    await expect(assertEnabled('co-1', 'store-1')).resolves.toBeUndefined();
  });

  it("refuses a store it can't find for this company", async () => {
    const assertEnabled = make(undefined);

    await expect(assertEnabled('co-1', 'store-x')).rejects.toThrow(
      BadRequestException,
    );
  });
});
