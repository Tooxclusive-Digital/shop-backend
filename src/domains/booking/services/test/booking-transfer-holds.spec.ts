import { BookingCheckoutService } from '../booking-checkout.service';
import { AppointmentOrdersService } from 'src/domains/commerce/orders/appointment-orders.service';
import { orders, payments } from 'src/infrastructure/drizzle/schema';

/**
 * A booking held for a bank transfer gets its order (and a pending payment)
 * up front, for the guest's proof. When the money never comes, the sweep
 * frees the slot and the order goes with it, unless something was paid.
 */
describe('Bank transfer booking holds', () => {
  describe('BookingCheckoutService.sweepExpiredHolds', () => {
    const make = (released: unknown[][]) => {
      const queue = [...released];
      const reasons: string[] = [];
      const db = {
        update: () => ({
          set: (values: any) => {
            reasons.push(values.cancellationReason);
            const w: any = {};
            w.where = () => w;
            w.returning = () => w;
            w.execute = async () => queue.shift() ?? [];
            return w;
          },
        }),
      };
      const appointmentOrders = {
        cancelUnpaidBookingOrder: jest.fn().mockResolvedValue(undefined),
      };
      const svc = Object.create(
        BookingCheckoutService.prototype,
      ) as BookingCheckoutService;
      Object.assign(svc, { db, appointmentOrders });
      return { svc, db, reasons, appointmentOrders };
    };

    it('cancels lapsed transfer holds and their orders', async () => {
      const t = make([
        [{ id: 'hold-1' }],
        [],
        [{ id: 'appt-1', companyId: 'co', orderId: 'order-1' }],
      ]);

      await expect(t.svc.sweepExpiredHolds()).resolves.toBe(2);

      expect(t.reasons[2]).toBe(
        'Booking hold expired before the transfer arrived',
      );
      expect(
        t.appointmentOrders.cancelUnpaidBookingOrder,
      ).toHaveBeenCalledTimes(1);
      expect(t.appointmentOrders.cancelUnpaidBookingOrder).toHaveBeenCalledWith(
        t.db,
        'co',
        'order-1',
      );
    });

    it("still frees the slot when an order can't be cancelled", async () => {
      const t = make([
        [],
        [],
        [{ id: 'appt-1', companyId: 'co', orderId: 'order-1' }],
      ]);
      t.appointmentOrders.cancelUnpaidBookingOrder.mockRejectedValue(
        new Error('db down'),
      );
      const log = jest.spyOn(console, 'error').mockImplementation(() => {});

      await expect(t.svc.sweepExpiredHolds()).resolves.toBe(1);
      log.mockRestore();
    });
  });

  describe('AppointmentOrdersService.cancelUnpaidBookingOrder', () => {
    const makeTx = (succeeded: unknown[]) => {
      const writes: Array<{ op: string; table: unknown; values?: any }> = [];
      const tx: any = {
        select: () => {
          const c: any = {};
          for (const m of ['from', 'where', 'limit']) c[m] = () => c;
          c.execute = async () => succeeded;
          return c;
        },
        delete: (table: unknown) => {
          writes.push({ op: 'delete', table });
          return { where: () => ({ execute: async () => [] }) };
        },
        update: (table: unknown) => ({
          set: (values: any) => {
            writes.push({ op: 'update', table, values });
            return { where: () => ({ execute: async () => [] }) };
          },
        }),
      };
      return { tx, writes };
    };
    const svc = Object.create(
      AppointmentOrdersService.prototype,
    ) as AppointmentOrdersService;

    it('removes the unproven pending payment and cancels the order', async () => {
      const { tx, writes } = makeTx([]);

      await svc.cancelUnpaidBookingOrder(tx, 'co', 'order-1');

      expect(writes).toEqual([
        { op: 'delete', table: payments },
        expect.objectContaining({
          op: 'update',
          table: orders,
          values: expect.objectContaining({ status: 'cancelled' }),
        }),
      ]);
    });

    it('leaves an order with a payment that succeeded alone', async () => {
      const { tx, writes } = makeTx([{ id: 'pay-1' }]);

      await svc.cancelUnpaidBookingOrder(tx, 'co', 'order-1');

      expect(writes).toHaveLength(0);
    });
  });
});
