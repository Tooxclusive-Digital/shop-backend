import { PaymentService } from '../payment.service';

// A part payment takes an order out of Draft; a booking's order is found
// by its appointment.
describe('PaymentService part payments', () => {
  const service = Object.create(PaymentService.prototype) as any;

  const chain = (rows: unknown[]) => {
    const q: any = {};
    for (const m of [
      'select',
      'from',
      'where',
      'limit',
      'update',
      'set',
      'returning',
    ]) {
      q[m] = jest.fn(() => q);
    }
    q.execute = jest.fn().mockResolvedValue(rows);
    return q;
  };

  it('moves a draft to pending_payment and says so', async () => {
    const tx = chain([{ id: 'order-1' }]);
    await expect(
      service.partPaidOutOfDraftInTx(tx, 'company-1', 'order-1'),
    ).resolves.toBe(true);
    expect(tx.set).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'pending_payment' }),
    );
  });

  it('leaves an order that isn’t a draft as it is', async () => {
    const tx = chain([]);
    await expect(
      service.partPaidOutOfDraftInTx(tx, 'company-1', 'order-1'),
    ).resolves.toBe(false);
  });

  it('knows a booking’s order by its appointment', async () => {
    await expect(
      service.isBookingOrderInTx(
        chain([{ id: 'appt-1' }]),
        'company-1',
        'order-1',
      ),
    ).resolves.toBe(true);
    await expect(
      service.isBookingOrderInTx(chain([]), 'company-1', 'order-1'),
    ).resolves.toBe(false);
  });
});
