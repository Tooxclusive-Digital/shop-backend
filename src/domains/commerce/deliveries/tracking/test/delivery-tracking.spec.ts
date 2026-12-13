/// <reference types="jest" />
import { BadRequestException } from '@nestjs/common';
import { DeliveryTrackingService } from '../../delivery-tracking.service';
import { DeliveriesService } from '../../deliveries.service';

/**
 * What a shopper sees of a delivery, and "I've got it"
 * (docs/deliveries/tracking.md).
 */

const ORDER = {
  id: 'order-1',
  companyId: 'company-1',
  storeId: 'store-1',
  orderNumber: 'ORD-000214',
  status: 'fulfilled',
  createdAt: new Date('2026-12-10T09:00:00Z'),
  paidAt: new Date('2026-12-10T09:05:00Z'),
  paymentMethodType: 'paystack',
  deliveryMethodType: 'shipping',
  trackingCode: '7KQ4M9XP',
  shippingAddress: {
    address1: '3 Bishop Durosimi-Etti Drive',
    city: 'Lekki',
    state: 'Lagos',
    phone: '0800',
  },
};

const DELIVERY = {
  id: 'delivery-1',
  companyId: 'company-1',
  orderId: 'order-1',
  storeId: 'store-1',
  status: 'out',
  packedAt: new Date('2026-12-10T12:00:00Z'),
  outAt: new Date('2026-12-11T10:00:00Z'),
  deliveredAt: null,
  failedAt: null,
  failedReason: null,
  verifiedBy: null,
  assignedUserId: null,
  riderName: 'GIG Logistics',
  carriedBy: 'courier',
  courier: 'gig',
  courierName: null,
  courierRef: 'GIG-55012',
  codeHash: null,
};

/** A drizzle chain whose execute() resolves to `rows`. */
const chain = (rows: unknown[]) => {
  const q: any = {};
  for (const m of ['select', 'from', 'where', 'limit', 'orderBy']) {
    q[m] = jest.fn(() => q);
  }
  q.execute = jest.fn().mockResolvedValue(rows);
  return q;
};

const build = (opts: {
  order?: Record<string, unknown> | null;
  delivery?: Record<string, unknown> | null;
  delivers?: boolean;
}) => {
  const deliveries = {
    deliversAt: jest.fn().mockResolvedValue(opts.delivers ?? true),
    itemsOf: jest.fn().mockResolvedValue([
      {
        name: 'Silk pillowcase',
        detail: 'Ivory',
        quantity: 2,
        imageUrl: null,
      },
    ]),
    confirmByCustomer: jest.fn().mockResolvedValue(undefined),
  };
  const service = new DeliveryTrackingService(
    chain([]) as any,
    deliveries as unknown as DeliveriesService,
  );
  const order = opts.order === null ? null : { ...ORDER, ...opts.order };
  const delivery =
    opts.delivery === null ? null : { ...DELIVERY, ...opts.delivery };
  (service as any).loadOrder = jest.fn().mockResolvedValue(order);
  (service as any).deliveryOf = jest.fn().mockResolvedValue(delivery);
  return { service, deliveries };
};

describe('DeliveryTrackingService', () => {
  it('shows the courier and its number, the steps, and the number', async () => {
    const { service } = build({});
    const block = await service.forOrder('company-1', 'store-1', 'order-1');
    expect(block).toMatchObject({
      trackingCode: '7KQ4-M9XP',
      status: 'out',
      carrier: { kind: 'courier', name: 'GIG Logistics', ref: 'GIG-55012' },
      canConfirm: true,
    });
    expect(block!.steps.map((s) => s.step)).toEqual(['packed', 'out']);
  });

  it('has nothing for an order that isn’t for delivery', async () => {
    const { service } = build({ order: { deliveryMethodType: 'pickup' } });
    await expect(
      service.forOrder('company-1', 'store-1', 'order-1'),
    ).resolves.toBeNull();
  });

  it('gives no number where the store doesn’t use Deliveries', async () => {
    const { service } = build({
      order: { trackingCode: null },
      delivery: null,
      delivers: false,
    });
    await expect(
      service.forOrder('company-1', 'store-1', 'order-1'),
    ).resolves.toBeNull();
  });

  it('doesn’t offer “I’ve got it” when the rider has a code to check', async () => {
    const { service } = build({
      delivery: {
        carriedBy: 'rider',
        courier: null,
        courierRef: null,
        riderName: 'Tunde Bello',
        codeHash: 'hash',
      },
    });
    const block = await service.forOrder('company-1', 'store-1', 'order-1');
    expect(block!.canConfirm).toBe(false);
    // First name only: the shopper sees it.
    expect(block!.carrier).toEqual({ kind: 'rider', name: 'Tunde' });
  });

  it('names no one before it goes out', async () => {
    const { service } = build({
      delivery: { status: 'ready', outAt: null, riderName: 'Tunde' },
    });
    const block = await service.forOrder('company-1', 'store-1', 'order-1');
    expect(block!.carrier).toBeNull();
  });

  it('shows the Track page only the area, never the street or phone', async () => {
    const { service } = build({});
    (service as any).findByCode = jest.fn().mockResolvedValue({ ...ORDER });
    const page = await service.byCode('company-1', 'store-1', '7kq4-m9xp');
    expect(page.area).toBe('Lekki, Lagos');
    expect(JSON.stringify(page)).not.toContain('Bishop');
    expect(JSON.stringify(page)).not.toContain('0800');
  });

  it('confirms through the deliveries service', async () => {
    const { service, deliveries } = build({});
    await service.confirm('company-1', 'store-1', { orderId: 'order-1' });
    expect(deliveries.confirmByCustomer).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'delivery-1' }),
    );
  });
});

describe('DeliveriesService.confirmByCustomer', () => {
  const service = new DeliveriesService(
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );

  it('refuses a delivery that went out with a code', async () => {
    await expect(
      service.confirmByCustomer({ ...DELIVERY, codeHash: 'hash' } as any),
    ).rejects.toThrow(BadRequestException);
  });

  it('refuses a delivery that isn’t out', async () => {
    await expect(
      service.confirmByCustomer({ ...DELIVERY, status: 'ready' } as any),
    ).rejects.toThrow('This order isn’t out for delivery yet.');
  });
});
