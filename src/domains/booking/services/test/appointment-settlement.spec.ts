import { BadRequestException } from '@nestjs/common';
import { AppointmentsService } from '../appointments.service';

/**
 * Completing an appointment settles its money: the balance is recorded
 * and the order fulfilled. That is a real write against a merchant's
 * ledger, so the branches that decide whether to write — and the order
 * the writes happen in — are exercised directly.
 *
 * The private settle* methods are called straight rather than through
 * updateStatus, which would need the whole appointment/email/calendar
 * apparatus mocked to reach three lines of decision-making.
 */
describe('AppointmentsService settlement', () => {
  const tx = {} as any;

  const makeService = (
    appointmentOrders: Record<string, jest.Mock>,
    paymentService: Record<string, jest.Mock> = {
      recordOrderPayment: jest.fn(),
    },
  ) => {
    const svc = Object.create(AppointmentsService.prototype);
    Object.assign(svc, { appointmentOrders, paymentService });
    return svc;
  };

  const appointment = (overrides: Record<string, unknown> = {}) =>
    ({
      id: 'appt-1',
      currency: 'NGN',
      priceMinor: 50_000_00,
      depositMinor: 15_000_00,
      orderId: 'order-1',
      ...overrides,
    }) as any;

  const user = { id: 'user-1' } as any;

  // A settle path always writes the cached paymentStatus rollup last.
  const txWithUpdate = () => {
    const execute = jest.fn();
    const where = jest.fn(() => ({ execute }));
    const set = jest.fn(() => ({ where }));
    return { update: jest.fn(() => ({ set })), _set: set, _execute: execute };
  };

  describe('completion', () => {
    it('records the outstanding balance, then fulfils', async () => {
      const calls: string[] = [];
      const orders = {
        ensureOrderForAppointment: jest.fn(async () => {
          calls.push('ensure');
          return { orderId: 'order-1', created: false };
        }),
        getOutstandingMinor: jest.fn(async () => ({
          totalMinor: 50_000_00,
          paidMinor: 15_000_00,
          outstandingMinor: 35_000_00,
        })),
        fulfilServiceOrder: jest.fn(async () => {
          calls.push('fulfil');
        }),
      };
      const payments = {
        recordOrderPayment: jest.fn(async () => {
          calls.push('pay');
        }),
      };
      const svc = makeService(orders, payments);
      const t = txWithUpdate();

      await svc.settleCompletedAppointment(t, 'co-1', appointment(), user);

      expect(payments.recordOrderPayment).toHaveBeenCalledWith(
        expect.objectContaining({ orderId: 'order-1', amount: 35_000 }),
        'co-1',
        'user-1',
        { tx: t },
      );
      // recordOrderPayment rejects an order that is not awaiting payment,
      // so paying after fulfilling would be impossible.
      expect(calls).toEqual(['ensure', 'pay', 'fulfil']);
    });

    it('fulfils without a payment when nothing is outstanding', async () => {
      const orders = {
        ensureOrderForAppointment: jest.fn(async () => ({
          orderId: 'order-1',
          created: false,
        })),
        getOutstandingMinor: jest.fn(async () => ({
          totalMinor: 50_000_00,
          paidMinor: 50_000_00,
          outstandingMinor: 0,
        })),
        fulfilServiceOrder: jest.fn(),
      };
      const payments = { recordOrderPayment: jest.fn() };
      const svc = makeService(orders, payments);

      await svc.settleCompletedAppointment(
        txWithUpdate(),
        'co-1',
        appointment(),
        user,
      );

      expect(payments.recordOrderPayment).not.toHaveBeenCalled();
      expect(orders.fulfilServiceOrder).toHaveBeenCalled();
    });

    it('does nothing for a free appointment that never had an order', async () => {
      const orders = {
        ensureOrderForAppointment: jest.fn(),
        getOutstandingMinor: jest.fn(),
        fulfilServiceOrder: jest.fn(),
      };
      const svc = makeService(orders);

      await svc.settleCompletedAppointment(
        txWithUpdate(),
        'co-1',
        appointment({ priceMinor: 0, depositMinor: null, orderId: null }),
        user,
      );

      expect(orders.ensureOrderForAppointment).not.toHaveBeenCalled();
    });

    it('still settles a free appointment that somehow has an order', async () => {
      const orders = {
        ensureOrderForAppointment: jest.fn(async () => ({
          orderId: 'order-1',
          created: false,
        })),
        getOutstandingMinor: jest.fn(async () => ({
          totalMinor: 0,
          paidMinor: 0,
          outstandingMinor: 0,
        })),
        fulfilServiceOrder: jest.fn(),
      };
      const svc = makeService(orders);

      await svc.settleCompletedAppointment(
        txWithUpdate(),
        'co-1',
        appointment({ priceMinor: 0, depositMinor: null }),
        user,
      );

      expect(orders.fulfilServiceOrder).toHaveBeenCalled();
    });

    it('refuses to record money without a staff user to attribute it to', async () => {
      const svc = makeService({
        ensureOrderForAppointment: jest.fn(),
        getOutstandingMinor: jest.fn(),
        fulfilServiceOrder: jest.fn(),
      });

      await expect(
        svc.settleCompletedAppointment(tx, 'co-1', appointment(), undefined),
      ).rejects.toThrow(BadRequestException);
    });

    it('marks the appointment paid once settled', async () => {
      const orders = {
        ensureOrderForAppointment: jest.fn(async () => ({
          orderId: 'order-1',
          created: false,
        })),
        getOutstandingMinor: jest.fn(async () => ({
          totalMinor: 100,
          paidMinor: 100,
          outstandingMinor: 0,
        })),
        fulfilServiceOrder: jest.fn(),
      };
      const svc = makeService(orders);
      const t = txWithUpdate();

      await svc.settleCompletedAppointment(t, 'co-1', appointment(), user);

      expect(t._set).toHaveBeenCalledWith(
        expect.objectContaining({ paymentStatus: 'succeeded' }),
      );
    });
  });

  describe('no-show', () => {
    const noShowDto = (depositRefunded?: boolean) =>
      ({ status: 'no_show', depositRefunded }) as any;

    it('refuses without an answer when a deposit was taken', async () => {
      const orders = {
        getOutstandingMinor: jest.fn(async () => ({
          totalMinor: 50_000_00,
          paidMinor: 15_000_00,
          outstandingMinor: 35_000_00,
        })),
        closeNoShowOrder: jest.fn(),
      };
      const svc = makeService(orders);

      await expect(
        svc.settleNoShowAppointment(
          tx,
          'co-1',
          appointment(),
          noShowDto(undefined),
          user,
        ),
      ).rejects.toThrow(/refunded/i);
      expect(orders.closeNoShowOrder).not.toHaveBeenCalled();
    });

    it('names the amount at stake in the error', async () => {
      const svc = makeService({
        getOutstandingMinor: jest.fn(async () => ({
          totalMinor: 50_000_00,
          paidMinor: 15_000_00,
          outstandingMinor: 35_000_00,
        })),
        closeNoShowOrder: jest.fn(),
      });

      await expect(
        svc.settleNoShowAppointment(
          tx,
          'co-1',
          appointment(),
          noShowDto(undefined),
          user,
        ),
      ).rejects.toThrow(/15000\.00 NGN/);
    });

    it('passes the refund answer through, both ways', async () => {
      for (const answer of [true, false]) {
        const orders = {
          getOutstandingMinor: jest.fn(async () => ({
            totalMinor: 50_000_00,
            paidMinor: 15_000_00,
            outstandingMinor: 35_000_00,
          })),
          closeNoShowOrder: jest.fn(),
        };
        const svc = makeService(orders);

        await svc.settleNoShowAppointment(
          tx,
          'co-1',
          appointment(),
          noShowDto(answer),
          user,
        );

        expect(orders.closeNoShowOrder).toHaveBeenCalledWith(
          tx,
          'co-1',
          'order-1',
          answer,
          user,
          undefined,
        );
      }
    });

    it('closes an unpaid no-show without asking anything', async () => {
      const orders = {
        getOutstandingMinor: jest.fn(async () => ({
          totalMinor: 50_000_00,
          paidMinor: 0,
          outstandingMinor: 50_000_00,
        })),
        closeNoShowOrder: jest.fn(),
      };
      const svc = makeService(orders);

      await svc.settleNoShowAppointment(
        tx,
        'co-1',
        appointment(),
        noShowDto(undefined),
        user,
      );

      expect(orders.closeNoShowOrder).toHaveBeenCalledWith(
        tx,
        'co-1',
        'order-1',
        false,
        user,
        undefined,
      );
    });

    it('does nothing when no order was ever created', async () => {
      const orders = {
        getOutstandingMinor: jest.fn(),
        closeNoShowOrder: jest.fn(),
      };
      const svc = makeService(orders);

      await svc.settleNoShowAppointment(
        tx,
        'co-1',
        appointment({ orderId: null }),
        noShowDto(undefined),
        user,
      );

      expect(orders.getOutstandingMinor).not.toHaveBeenCalled();
      expect(orders.closeNoShowOrder).not.toHaveBeenCalled();
    });
  });
});
