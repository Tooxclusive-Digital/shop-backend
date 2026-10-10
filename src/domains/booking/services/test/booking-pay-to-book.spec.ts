import { BadRequestException } from '@nestjs/common';
import { BookingCheckoutService } from '../booking-checkout.service';

/**
 * A store takes payment to book when its site is on a booking theme
 * (Calla, Clair de Lune) and it can take Paystack payments. Such a store
 * never books unpaid; every other store keeps instant booking.
 */
describe('BookingCheckoutService: pay to book', () => {
  const make = (opts: { themeKey?: string | null; paystack?: boolean }) => {
    const chain: Record<string, unknown> = {};
    for (const m of ['from', 'innerJoin', 'where', 'orderBy', 'limit']) {
      chain[m] = () => chain;
    }
    chain.execute = async () =>
      opts.themeKey === null ? [] : [{ key: opts.themeKey ?? 'calla' }];

    const svc = Object.create(
      BookingCheckoutService.prototype,
    ) as BookingCheckoutService;
    Object.assign(svc, {
      db: { select: () => chain },
      paymentMethods: {
        getCheckoutMethods: jest.fn().mockResolvedValue({
          methods: opts.paystack
            ? [{ method: 'gateway', provider: 'paystack' }]
            : [{ method: 'whatsapp', available: true }],
        }),
      },
    });
    return svc;
  };

  it('takes payment on a booking theme with Paystack', async () => {
    const svc = make({ themeKey: 'calla', paystack: true });

    await expect(svc.takesPaymentToBook('co', 'store')).resolves.toBe(true);
    await expect(
      svc.assertInstantBookingAllowed('co', 'store'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('keeps instant booking on a booking theme without Paystack (for now)', async () => {
    const svc = make({ themeKey: 'clair', paystack: false });

    await expect(svc.takesPaymentToBook('co', 'store')).resolves.toBe(false);
  });

  it('keeps instant booking on any other theme', async () => {
    const svc = make({ themeKey: 'andrea', paystack: true });

    await expect(svc.takesPaymentToBook('co', 'store')).resolves.toBe(false);
    await expect(
      svc.assertInstantBookingAllowed('co', 'store'),
    ).resolves.toBeUndefined();
  });

  it('keeps instant booking for a store with no site yet', async () => {
    const svc = make({ themeKey: null, paystack: true });

    await expect(svc.takesPaymentToBook('co', 'store')).resolves.toBe(false);
  });
});
