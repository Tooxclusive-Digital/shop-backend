import {
  CheckoutPaymentReconcileCronService,
  reconcileWindow,
} from '../checkout-payment-reconcile.cron.service';

// nanoid ships ESM only, which Jest's CommonJS transform can't load.
jest.mock('nanoid', () => ({ nanoid: () => 'testref1' }));

const NOW = new Date('2026-10-05T10:15:00Z');

describe('reconcileWindow', () => {
  const hoursBefore = (now: Date, at: Date) =>
    (now.getTime() - at.getTime()) / 3_600_000;

  it('looks back three hours on most runs', () => {
    expect(hoursBefore(NOW, reconcileWindow(NOW).oldest)).toBe(3);
  });

  it('looks back two days on the run at the top of the hour', () => {
    const onTheHour = new Date('2026-10-05T10:00:00Z');
    expect(hoursBefore(onTheHour, reconcileWindow(onTheHour).oldest)).toBe(48);
  });

  it("leaves the last ten minutes to the shopper's own browser", () => {
    expect(NOW.getTime() - reconcileWindow(NOW).newest.getTime()).toBe(
      10 * 60_000,
    );
  });
});

describe('CheckoutPaymentReconcileCronService.sweep', () => {
  let db: any;
  let cardPayments: { confirm: jest.Mock };
  let service: CheckoutPaymentReconcileCronService;

  const attempt = (reference: string) => ({ id: reference, reference });

  beforeEach(() => {
    db = {
      select: jest.fn(() => db),
      from: jest.fn(() => db),
      where: jest.fn(() => db),
      orderBy: jest.fn(() => db),
      limit: jest.fn(() => db),
      execute: jest.fn().mockResolvedValue([]),
    };
    cardPayments = {
      confirm: jest.fn().mockResolvedValue({ state: 'pending' }),
    };
    service = new CheckoutPaymentReconcileCronService(db, cardPayments as any);
  });

  it('asks about each open card payment and counts the ones that became orders', async () => {
    db.execute.mockResolvedValue([attempt('CHK-1'), attempt('CHK-2')]);
    cardPayments.confirm
      .mockResolvedValueOnce({ state: 'paid', orderId: 'order-1' })
      .mockResolvedValueOnce({ state: 'pending' });

    await expect(service.sweep(NOW)).resolves.toEqual({
      checked: 2,
      confirmed: 1,
    });
    expect(cardPayments.confirm).toHaveBeenCalledTimes(2);
  });

  it('carries on past a payment that fails to check', async () => {
    db.execute.mockResolvedValue([attempt('CHK-1'), attempt('CHK-2')]);
    cardPayments.confirm
      .mockRejectedValueOnce(
        new Error('This payment does not match the checkout.'),
      )
      .mockResolvedValueOnce({ state: 'paid', orderId: 'order-2' });

    await expect(service.sweep(NOW)).resolves.toEqual({
      checked: 2,
      confirmed: 1,
    });
  });

  it('stops for the run when Paystack rate-limits it', async () => {
    db.execute.mockResolvedValue([attempt('CHK-1'), attempt('CHK-2')]);
    cardPayments.confirm.mockRejectedValueOnce({
      isAxiosError: true,
      response: { status: 429 },
    });

    await service.sweep(NOW);

    expect(cardPayments.confirm).toHaveBeenCalledTimes(1);
  });
});
