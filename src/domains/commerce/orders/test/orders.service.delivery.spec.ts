import { BadRequestException } from '@nestjs/common';
import { OrdersService } from '../orders.service';
import { initialDeliveryMethod } from '../manual-orders.service';
import {
  orderEvents,
  orders,
  pickupLocations,
} from 'src/infrastructure/drizzle/schema';

/**
 * How an order reaches the customer: Delivery, Pickup or In store, set from
 * the order page, and a delivery fee that marks an order as a delivery.
 *
 * The query builder is stubbed: what's tested is what gets written.
 */
describe('OrdersService delivery', () => {
  const baseOrder = {
    id: 'order-1',
    companyId: 'co-1',
    storeId: 'store-1',
    status: 'pending_payment',
    deliveryMethodType: null as string | null,
    pickupLocationId: null as string | null,
    shippingMethodLabel: null as string | null,
    subtotal: '20000.00',
    subtotalMinor: 2000000,
    discountTotal: '0.00',
    discountTotalMinor: 0,
    shippingTotal: '0.00',
    shippingTotalMinor: 0,
    total: '20000.00',
    totalMinor: 2000000,
  };

  const make = (
    order: Partial<typeof baseOrder>,
    pickup: { id: string; name: string } | null = {
      id: 'pickup-1',
      name: 'Lekki',
    },
  ) => {
    const row = { ...baseOrder, ...order };
    const updates: Record<string, any>[] = [];
    const events: Record<string, any>[] = [];

    const chain = (rows: unknown[]) => {
      const c: Record<string, unknown> = {};
      for (const m of ['where', 'for', 'limit']) c[m] = () => c;
      c.execute = async () => rows;
      return c;
    };

    const tx = {
      select: () => ({
        from: (table: unknown) =>
          chain(
            table === orders
              ? [row]
              : table === pickupLocations && pickup
                ? [pickup]
                : [],
          ),
      }),
      update: (table: unknown) => ({
        set: (values: Record<string, any>) => {
          if (table === orders) updates.push(values);
          const c: Record<string, unknown> = {};
          c.where = () => c;
          c.returning = () => c;
          c.execute = async () => [{ ...row, ...values }];
          return c;
        },
      }),
      insert: (table: unknown) => ({
        values: async (values: Record<string, any>) => {
          if (table === orderEvents) events.push(values);
        },
      }),
    };

    const db = {
      transaction: async (cb: (t: typeof tx) => unknown) => cb(tx),
      ...tx,
    };

    const svc = new OrdersService(
      db as never,
      { bumpCompanyVersion: jest.fn() } as never, // cache
      {} as never, // stock
      {} as never, // ledger
      {} as never, // zohoBooks
      {} as never, // notifications
      {} as never, // payments
      {} as never, // loyalty
      {} as never, // audit
      {} as never, // invoices
      { emit: jest.fn() } as never, // events
      {} as never, // companySettings
    );

    return { svc, updates, events };
  };

  describe('setDelivery', () => {
    it('sets a pickup with the checkout label and drops the delivery fee', async () => {
      const { svc, updates, events } = make({
        deliveryMethodType: 'shipping',
        shippingTotal: '3500.00',
        shippingTotalMinor: 350000,
        total: '23500.00',
        totalMinor: 2350000,
      });

      const res = await svc.setDelivery('co-1', 'order-1', {
        type: 'pickup',
        pickupLocationId: 'pickup-1',
      });

      expect(res.feeChanged).toBe(true);
      expect(updates[0]).toMatchObject({
        deliveryMethodType: 'pickup',
        pickupLocationId: 'pickup-1',
        shippingMethodLabel: 'Pickup - Lekki',
        shippingTotal: '0',
        shippingTotalMinor: 0,
        total: '20000.00',
        totalMinor: 2000000,
      });
      expect(events[0]).toMatchObject({
        type: 'delivery_updated',
        message: 'Delivery set to Pickup - Lekki, fee 0',
      });
    });

    it("refuses a pickup location that isn't this store's", async () => {
      const { svc, updates } = make({}, null);

      await expect(
        svc.setDelivery('co-1', 'order-1', {
          type: 'pickup',
          pickupLocationId: 'elsewhere',
        }),
      ).rejects.toThrow("Choose one of this store's pickup locations");
      expect(updates).toHaveLength(0);
    });

    it('keeps the current fee and tidies the name when no new fee is given', async () => {
      const { svc, updates } = make({
        shippingTotal: '3500.00',
        shippingTotalMinor: 350000,
      });

      const res = await svc.setDelivery('co-1', 'order-1', {
        type: 'shipping',
        methodLabel: '  GIG Logistics ',
      });

      expect(res.feeChanged).toBe(false);
      expect(updates[0]).toEqual({
        deliveryMethodType: 'shipping',
        pickupLocationId: null,
        shippingMethodLabel: 'GIG Logistics',
        updatedAt: expect.any(Date),
      });
    });

    it('records an in-store hand-over on a paid order that has no fee', async () => {
      const { svc, updates } = make({ status: 'paid' });

      const res = await svc.setDelivery('co-1', 'order-1', {
        type: 'in_store',
      });

      expect(res.feeChanged).toBe(false);
      expect(updates[0]).toMatchObject({
        deliveryMethodType: 'in_store',
        shippingMethodLabel: null,
      });
      expect(updates[0]).not.toHaveProperty('total');
    });

    it('will not drop the fee from a paid order', async () => {
      const { svc, updates } = make({
        status: 'paid',
        deliveryMethodType: 'shipping',
        shippingTotal: '3500.00',
        shippingTotalMinor: 350000,
      });

      await expect(
        svc.setDelivery('co-1', 'order-1', { type: 'in_store' }),
      ).rejects.toThrow(BadRequestException);
      expect(updates).toHaveLength(0);
    });

    it('will not change a cancelled order', async () => {
      const { svc } = make({ status: 'cancelled' });

      await expect(
        svc.setDelivery('co-1', 'order-1', { type: 'in_store' }),
      ).rejects.toThrow('Delivery cannot be changed on a cancelled order');
    });
  });

  describe('updateShippingFee', () => {
    it('makes an in-store order a delivery once it has a fee', async () => {
      const { svc, updates } = make({ deliveryMethodType: 'in_store' });

      await svc.updateShippingFee('co-1', 'order-1', 2500);

      expect(updates[0]).toMatchObject({
        deliveryMethodType: 'shipping',
        pickupLocationId: null,
        shippingMethodLabel: null,
        shippingTotalMinor: 250000,
        totalMinor: 2250000,
      });
    });

    it('leaves the choice alone when the fee is cleared', async () => {
      const { svc, updates } = make({ deliveryMethodType: 'in_store' });

      await svc.updateShippingFee('co-1', 'order-1', 0);

      expect(updates[0]).not.toHaveProperty('deliveryMethodType');
    });

    it("keeps a delivery's method name when only its fee changes", async () => {
      const { svc, updates } = make({
        deliveryMethodType: 'shipping',
        shippingMethodLabel: 'GIG Logistics',
      });

      await svc.updateShippingFee('co-1', 'order-1', 4000);

      expect(updates[0]).not.toHaveProperty('shippingMethodLabel');
    });
  });

  describe('initialDeliveryMethod', () => {
    it('starts a till sale and a walk-in in store', () => {
      expect(initialDeliveryMethod('pos', false, false)).toBe('in_store');
      expect(initialDeliveryMethod('manual', false, false)).toBe('in_store');
    });

    it('starts a walk-in given an address as a delivery', () => {
      expect(initialDeliveryMethod('manual', false, true)).toBe('shipping');
    });

    it('leaves a quote or a WhatsApp order undecided until it has an address', () => {
      expect(initialDeliveryMethod('manual', true, false)).toBeNull();
      expect(initialDeliveryMethod('whatsapp', false, false)).toBeNull();
      expect(initialDeliveryMethod('whatsapp', false, true)).toBe('shipping');
    });
  });

  describe('a paid order whose fee changes', () => {
    const paidWithFee = {
      status: 'paid',
      deliveryMethodType: 'shipping',
      shippingTotal: '3500.00',
      shippingTotalMinor: 350000,
      total: '23500.00',
      totalMinor: 2350000,
    };

    it('drops the fee inside the edit that holds it to what was paid', async () => {
      // OrderEditsService passes allowPaid; it then puts the difference
      // on store credit.
      const { svc, updates } = make(paidWithFee);

      const res = await svc.setDelivery(
        'co-1',
        'order-1',
        { type: 'in_store' },
        undefined,
        undefined,
        { tx: undefined, allowPaid: true },
      );

      expect(res.feeChanged).toBe(true);
      expect(updates[0]).toMatchObject({
        deliveryMethodType: 'in_store',
        shippingTotalMinor: 0,
        totalMinor: 2000000,
      });
    });

    it('is sent through that edit only when the fee would change', async () => {
      const { svc } = make(paidWithFee);

      await expect(
        svc.deliveryChangesPaidFee('co-1', 'order-1', {
          type: 'pickup',
          pickupLocationId: 'pickup-1',
        }),
      ).resolves.toBe(true);
      await expect(
        svc.deliveryChangesPaidFee('co-1', 'order-1', {
          type: 'shipping',
          methodLabel: 'GIG',
        }),
      ).resolves.toBe(false);
    });

    it('leaves an unpaid order to the usual path', async () => {
      const { svc } = make({ ...paidWithFee, status: 'pending_payment' });

      await expect(
        svc.deliveryChangesPaidFee('co-1', 'order-1', { type: 'in_store' }),
      ).resolves.toBe(false);
    });
  });
});
