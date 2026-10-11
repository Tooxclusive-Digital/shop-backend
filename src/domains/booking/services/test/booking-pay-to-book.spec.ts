import { BadRequestException } from '@nestjs/common';
import { BookingCheckoutService } from '../booking-checkout.service';

/**
 * A store takes payment to book when its site is on a booking theme
 * (Calla, Clair de Lune) and it offers a way to secure a booking: Paystack,
 * bank transfer or WhatsApp. Such a store never books unpaid; every other
 * store keeps instant booking.
 */
const PAYSTACK = { method: 'gateway', provider: 'paystack' };
const TRANSFER = {
  method: 'bank_transfer',
  bankDetails: { accountNumber: '0123456789', bankName: 'GTBank' },
};
const WHATSAPP = { method: 'whatsapp', available: true };
const CASH = { method: 'cash' };

describe('BookingCheckoutService: pay to book', () => {
  const make = (opts: {
    themeKey?: string | null;
    methods?: Record<string, unknown>[];
  }) => {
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
          methods: opts.methods ?? [PAYSTACK],
        }),
      },
    });
    return svc;
  };

  it('takes payment on a booking theme with Paystack', async () => {
    const svc = make({ themeKey: 'calla', methods: [PAYSTACK] });

    await expect(svc.takesPaymentToBook('co', 'store')).resolves.toBe(true);
    await expect(
      svc.assertInstantBookingAllowed('co', 'store'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('takes bookings by transfer or WhatsApp on a booking theme without Paystack', async () => {
    await expect(
      make({ themeKey: 'clair', methods: [TRANSFER] }).takesPaymentToBook(
        'co',
        'store',
      ),
    ).resolves.toBe(true);
    await expect(
      make({ themeKey: 'clair', methods: [WHATSAPP] }).takesPaymentToBook(
        'co',
        'store',
      ),
    ).resolves.toBe(true);
  });

  it('keeps instant booking on a booking theme with only cash, or a transfer with no account', async () => {
    await expect(
      make({ themeKey: 'calla', methods: [CASH] }).takesPaymentToBook(
        'co',
        'store',
      ),
    ).resolves.toBe(false);
    await expect(
      make({
        themeKey: 'calla',
        methods: [{ method: 'bank_transfer', bankDetails: {} }],
      }).takesPaymentToBook('co', 'store'),
    ).resolves.toBe(false);
  });

  it('lists the ways to book, without cash', async () => {
    const svc = make({ methods: [PAYSTACK, TRANSFER, WHATSAPP, CASH] });

    await expect(svc.bookingMethods('co', 'store')).resolves.toEqual({
      paystack: true,
      bankTransfer: TRANSFER.bankDetails,
      whatsapp: true,
    });
  });

  it('keeps instant booking on any other theme', async () => {
    const svc = make({ themeKey: 'andrea', methods: [PAYSTACK] });

    await expect(svc.takesPaymentToBook('co', 'store')).resolves.toBe(false);
    await expect(
      svc.assertInstantBookingAllowed('co', 'store'),
    ).resolves.toBeUndefined();
  });

  it('keeps instant booking for a store with no site yet', async () => {
    const svc = make({ themeKey: null, methods: [PAYSTACK] });

    await expect(svc.takesPaymentToBook('co', 'store')).resolves.toBe(false);
  });
});
