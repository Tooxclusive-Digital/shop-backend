import { BadRequestException } from '@nestjs/common';
import { BookingCheckoutService } from '../booking-checkout.service';

/**
 * A merchant who turns Bookings off under Plugins loses the Bookings
 * section in their admin, so the storefront must stop taking bookings
 * they could no longer see. Companies that never set the flag are left
 * as they were.
 */
describe('BookingCheckoutService: bookings switched off', () => {
  const make = (sub: Record<string, unknown> | null) => {
    const svc = Object.create(
      BookingCheckoutService.prototype,
    ) as BookingCheckoutService;
    Object.assign(svc, {
      subscriptions: { getWithPlan: jest.fn().mockResolvedValue(sub) },
    });
    return (
      svc as unknown as { assertEnabled: (c: string) => Promise<void> }
    ).assertEnabled.bind(svc);
  };

  const trialing = {
    status: 'trialing',
    trialEndsAt: new Date(Date.now() + 86_400_000),
    plan: { name: 'Starter' },
  };

  it('refuses online booking once the merchant has turned bookings off', async () => {
    const assertEnabled = make({ ...trialing, bookingsEnabled: false });

    await expect(assertEnabled('co-1')).rejects.toThrow(BadRequestException);
    await expect(assertEnabled('co-1')).rejects.toThrow(
      'Online booking is not available for this store',
    );
  });

  it('allows it when bookings are on', async () => {
    const assertEnabled = make({ ...trialing, bookingsEnabled: true });

    await expect(assertEnabled('co-1')).resolves.toBeUndefined();
  });

  it('leaves a company that never set the flag as it was', async () => {
    const assertEnabled = make({ ...trialing, bookingsEnabled: null });

    await expect(assertEnabled('co-1')).resolves.toBeUndefined();
  });
});
