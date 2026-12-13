import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, type SQL } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  deliveryEvents,
  orderDeliveries,
  orders,
  users,
} from 'src/infrastructure/drizzle/schema';
import { DeliveriesService } from './deliveries.service';
import { areaOf } from './delivery-rules';
import { courierLabel } from './tracking/couriers';
import {
  ensureTrackingCode,
  formatTrackingCode,
  normalizeTrackingCode,
} from './tracking/tracking-code';
import { deliveryTimeline, type ShopperStep } from './tracking/timeline';

const NOT_FOUND = "We couldn't find that number. It's on your order email.";

type TrackedOrder = {
  id: string;
  companyId: string;
  storeId: string;
  orderNumber: string;
  status: string;
  createdAt: Date | null;
  paidAt: Date | null;
  paymentMethodType: string | null;
  deliveryMethodType: string | null;
  trackingCode: string | null;
  shippingAddress: Record<string, any> | null;
};

/** What the shopper sees of a delivery, on the order page and the Track page. */
export type ShopperDelivery = {
  trackingCode: string | null;
  /** The delivery's status; null while there's no delivery yet. */
  status: string | null;
  /** Who has it now: the rider's first name, or the courier and its number. */
  carrier:
    | { kind: 'rider'; name: string | null }
    | { kind: 'courier'; name: string; ref: string | null }
    | null;
  steps: ShopperStep[];
  /** "I've got it": out, and not waiting on the customer's code. */
  canConfirm: boolean;
};

/**
 * The shopper's side of a delivery (docs/deliveries/tracking.md): the
 * steps on the order page, the Track page found by tracking number, and
 * "I've got it". Only what a stranger holding the number may see: steps,
 * the rider's first name or the courier, the area, and the items. No
 * amounts, phone numbers, email or street address.
 */
@Injectable()
export class DeliveryTrackingService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly deliveries: DeliveriesService,
  ) {}

  /**
   * The delivery block on the storefront order. Null for an order that
   * isn't for delivery, or at a store not using Deliveries with no
   * delivery yet.
   */
  async forOrder(
    companyId: string,
    storeId: string,
    orderId: string,
  ): Promise<ShopperDelivery | null> {
    const order = await this.loadOrder(
      companyId,
      storeId,
      eq(orders.id, orderId),
    );
    return order ? this.blockFor(order) : null;
  }

  /** The Track page: an order found by its tracking number at this store. */
  async byCode(companyId: string, storeId: string, raw: string) {
    const order = await this.findByCode(companyId, storeId, raw);
    const [block, items] = await Promise.all([
      this.blockFor(order),
      this.deliveries.itemsOf(companyId, order.id),
    ]);
    return {
      orderNumber: order.orderNumber,
      status: order.status,
      placedAt: order.createdAt,
      paidAt: order.paidAt,
      paymentMethodType: order.paymentMethodType,
      area: areaOf(order.shippingAddress),
      items: items.map((i) => ({
        name: i.name,
        detail: i.detail ?? null,
        quantity: i.quantity,
        imageUrl: i.imageUrl ?? null,
      })),
      delivery: block ?? {
        trackingCode: formatTrackingCode(order.trackingCode!),
        status: null,
        carrier: null,
        steps: [],
        canConfirm: false,
      },
    };
  }

  /** "I've got it", from the order page (by order) or the Track page (by number). */
  async confirm(
    companyId: string,
    storeId: string,
    by: { orderId: string } | { code: string },
  ): Promise<ShopperDelivery | null> {
    const order =
      'code' in by
        ? await this.findByCode(companyId, storeId, by.code)
        : await this.loadOrder(companyId, storeId, eq(orders.id, by.orderId));
    if (!order) throw new NotFoundException('Order not found');
    const d = await this.deliveryOf(companyId, order.id);
    if (!d) throw new NotFoundException('This order has no delivery yet.');
    await this.deliveries.confirmByCustomer(d);
    return this.blockFor(order);
  }

  // ───────────────────────────────────────────────────────────────────

  private async findByCode(companyId: string, storeId: string, raw: string) {
    const code = normalizeTrackingCode(raw);
    if (!code) throw new NotFoundException(NOT_FOUND);
    const order = await this.loadOrder(
      companyId,
      storeId,
      eq(orders.trackingCode, code),
    );
    if (!order) throw new NotFoundException(NOT_FOUND);
    return order;
  }

  private async loadOrder(
    companyId: string,
    storeId: string,
    match: SQL,
  ): Promise<TrackedOrder | null> {
    const [order] = await this.db
      .select({
        id: orders.id,
        companyId: orders.companyId,
        storeId: orders.storeId,
        orderNumber: orders.orderNumber,
        status: orders.status,
        createdAt: orders.createdAt,
        paidAt: orders.paidAt,
        paymentMethodType: orders.paymentMethodType,
        deliveryMethodType: orders.deliveryMethodType,
        trackingCode: orders.trackingCode,
        shippingAddress: orders.shippingAddress,
      })
      .from(orders)
      .where(
        and(
          eq(orders.companyId, companyId),
          eq(orders.storeId, storeId),
          match,
        ),
      )
      .limit(1)
      .execute();
    return (order as TrackedOrder) ?? null;
  }

  private async deliveryOf(companyId: string, orderId: string) {
    const [d] = await this.db
      .select()
      .from(orderDeliveries)
      .where(
        and(
          eq(orderDeliveries.companyId, companyId),
          eq(orderDeliveries.orderId, orderId),
        ),
      )
      .limit(1)
      .execute();
    return d ?? null;
  }

  private async blockFor(order: TrackedOrder): Promise<ShopperDelivery | null> {
    if (order.deliveryMethodType !== 'shipping') return null;
    const d = await this.deliveryOf(order.companyId, order.id);
    // No delivery yet: a number only where the store uses Deliveries.
    if (
      !d &&
      !order.trackingCode &&
      !(await this.deliveries.deliversAt(order.companyId, order.storeId))
    ) {
      return null;
    }
    const code =
      order.trackingCode ??
      (await ensureTrackingCode(this.db, order.companyId, order.id));
    const trackingCode = code ? formatTrackingCode(code) : null;

    // Called off (say the order changed to Pickup): the order's own steps.
    if (!d || d.status === 'cancelled') {
      return {
        trackingCode,
        status: d?.status ?? null,
        carrier: null,
        steps: [],
        canConfirm: false,
      };
    }

    const [events, riderFirstName] = await Promise.all([
      this.db
        .select({
          step: deliveryEvents.step,
          at: deliveryEvents.at,
          text: deliveryEvents.text,
          place: deliveryEvents.place,
          meta: deliveryEvents.meta,
          source: deliveryEvents.source,
        })
        .from(deliveryEvents)
        .where(eq(deliveryEvents.deliveryId, d.id))
        .orderBy(asc(deliveryEvents.at))
        .execute(),
      d.assignedUserId
        ? this.db
            .select({ firstName: users.firstName })
            .from(users)
            .where(eq(users.id, d.assignedUserId))
            .limit(1)
            .execute()
            .then((r) => r[0]?.firstName ?? null)
        : Promise.resolve(null),
    ]);

    const courier =
      d.carriedBy === 'courier' && d.courier
        ? {
            kind: 'courier' as const,
            name: courierLabel(d.courier, d.courierName) ?? 'Courier',
            ref: d.courierRef ?? null,
          }
        : null;
    const rider =
      !courier && (d.assignedUserId || d.riderName)
        ? {
            kind: 'rider' as const,
            name: riderFirstName ?? d.riderName?.trim().split(/\s+/)[0] ?? null,
          }
        : null;
    const carrier =
      d.status === 'out' || d.status === 'delivered'
        ? (courier ?? rider)
        : null;

    return {
      trackingCode,
      status: d.status,
      carrier,
      steps: deliveryTimeline(
        {
          packedAt: d.packedAt,
          outAt: d.outAt,
          deliveredAt: d.deliveredAt,
          failedAt: d.failedAt,
          failedReason: d.failedReason,
          verifiedBy: d.verifiedBy,
        },
        events,
        carrier?.name ?? null,
      ),
      canConfirm: d.status === 'out' && !d.codeHash,
    };
  }
}
