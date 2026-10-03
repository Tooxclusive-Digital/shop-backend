import {
  PaystackOrderReconcileCronService,
  reconcileWindow,
} from '../paystack-order-reconcile.cron.service';

const ORDER_ID = '01a100aa-0aba-7744-aaf8-d7d55cac541b';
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

  it("leaves the last ten minutes to checkout's own check", () => {
    expect(NOW.getTime() - reconcileWindow(NOW).newest.getTime()).toBe(
      10 * 60_000,
    );
  });
});

describe('PaystackOrderReconcileCronService.sweep', () => {
  let db: any;
  let paystack: { syncOrderPayment: jest.Mock };
  let service: PaystackOrderReconcileCronService;

  const order = (overrides: Record<string, any> = {}) => ({
    id: ORDER_ID,
    orderNumber: 'ORD-000169',
    createdAt: new Date('2026-10-05T09:00:00Z'),
    ...overrides,
  });

  beforeEach(() => {
    db = {
      select: jest.fn(() => db),
      from: jest.fn(() => db),
      innerJoin: jest.fn(() => db),
      where: jest.fn(() => db),
      orderBy: jest.fn(() => db),
      limit: jest.fn(() => db),
      execute: jest.fn().mockResolvedValue([]),
    };
    paystack = { syncOrderPayment: jest.fn().mockResolvedValue('not_paid') };
    service = new PaystackOrderReconcileCronService(db, paystack as any);
  });

  it("asks Paystack about each unpaid order by checkout's unique reference", async () => {
    db.execute.mockResolvedValue([order()]);

    await service.sweep(NOW);

    expect(paystack.syncOrderPayment).toHaveBeenCalledTimes(1);
    expect(paystack.syncOrderPayment).toHaveBeenCalledWith(
      ORDER_ID,
      'ORD-000169-d7d55cac541b',
    );
  });

  it('falls back to the bare order number for an order from before unique references', async () => {
    db.execute.mockResolvedValue([
      order({ createdAt: new Date('2026-10-03T12:00:00Z') }),
    ]);
    paystack.syncOrderPayment
      .mockResolvedValueOnce('not_found')
      .mockResolvedValueOnce('synced');

    await expect(service.sweep(NOW)).resolves.toEqual({
      checked: 1,
      confirmed: 1,
    });
    expect(paystack.syncOrderPayment).toHaveBeenLastCalledWith(
      ORDER_ID,
      'ORD-000169',
    );
  });

  it('never tries the bare order number for a newer order', async () => {
    db.execute.mockResolvedValue([order()]);
    paystack.syncOrderPayment.mockResolvedValue('not_found');

    await service.sweep(NOW);

    expect(paystack.syncOrderPayment).toHaveBeenCalledTimes(1);
  });

  it('only counts payments it recorded itself', async () => {
    db.execute.mockResolvedValue([
      order(),
      order({ id: '01a100aa-0aba-7744-9f31-0c2e6b1a7d40' }),
    ]);
    paystack.syncOrderPayment
      .mockResolvedValueOnce('synced')
      .mockResolvedValueOnce('already_synced');

    await expect(service.sweep(NOW)).resolves.toEqual({
      checked: 2,
      confirmed: 1,
    });
  });

  it('carries on past an order that fails', async () => {
    db.execute.mockResolvedValue([
      order(),
      order({ id: '01a100aa-0aba-7744-9f31-0c2e6b1a7d40' }),
    ]);
    paystack.syncOrderPayment
      .mockRejectedValueOnce(
        new Error('Paid amount (100) does not match order total (2500000)'),
      )
      .mockResolvedValueOnce('synced');

    await expect(service.sweep(NOW)).resolves.toEqual({
      checked: 2,
      confirmed: 1,
    });
  });

  it('stops for the run when Paystack rate-limits it', async () => {
    db.execute.mockResolvedValue([
      order(),
      order({ id: '01a100aa-0aba-7744-9f31-0c2e6b1a7d40' }),
    ]);
    paystack.syncOrderPayment.mockRejectedValueOnce({
      isAxiosError: true,
      response: { status: 429 },
    });

    await service.sweep(NOW);

    expect(paystack.syncOrderPayment).toHaveBeenCalledTimes(1);
  });
});
