import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { orderEvents, orders } from 'src/infrastructure/drizzle/schema';
import { OrdersService } from 'src/domains/commerce/orders/orders.service';
import { ManualOrdersService } from 'src/domains/commerce/orders/manual-orders.service';
import { isFinishedOrder } from 'src/domains/commerce/orders/order-status-rules';
import { AdminCustomersService } from 'src/domains/customers/admin-customers.service';
import { LocationAccessService } from 'src/domains/iam/location-access/location-access.service';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import {
  ACTION_TOOL_PERMISSIONS,
  ActionActor,
  ActionKind,
  ActionRefused,
  ActionScope,
  PreviewRow,
  Prepared,
  money,
  numberArg,
} from '../action.types';
import { AddressIn, addressArg, addressLine } from './addresses';
import {
  DeliveryType,
  deliveryTypeArg,
  describeDelivery,
  orderAddressLine,
  pickPickup,
  savedAddressFor,
} from './delivery-shared';
import {
  canActOnOrder,
  findOrders,
  ordersRefError,
  statusLabel,
} from './orders-shared';

type DeliveryState = {
  type: string | null;
  pickupLocationId: string | null;
  label: string | null;
  fee: number;
  addressLine: string;
};

type DeliveryParams = {
  orderId: string;
  orderNumber: string;
  currency: string;
  customerId: string | null;
  statusBefore: string;
  before: DeliveryState & {
    shippingAddress: unknown;
    billingAddress: unknown;
  };
  /** null leaves the method as it is. */
  type: DeliveryType | null;
  pickupLocationId: string | null;
  pickupName: string | null;
  /** null leaves the fee as it is. */
  fee: number | null;
  address: AddressIn | null;
};

// A fee can't change once the order is paid, sent out or finished: the
// order page's rule (assertOrderTotalsEditable and setDelivery).
const FEE_LOCKED = [
  'paid',
  'awaiting_dispatch',
  'fulfilled',
  'refunded',
  'partially_refunded',
  'cancelled',
];

/**
 * How an order reaches the customer: delivery (with its fee), pickup from
 * one of the store's pickup points, or in store; and where it's delivered.
 * Runs through the order page's own changes: OrdersService.setDelivery for
 * the method and fee, and updateCustomerAndShipping with one of the
 * customer's saved addresses (a new address is saved on the customer
 * first), with the invoice following. Undo puts the method, fee and
 * address back, while nothing else has changed them.
 */
@Injectable()
export class OrderDeliveryAction implements ActionKind {
  readonly kind = 'order_delivery';
  readonly entity = 'order';
  readonly permissions = ACTION_TOOL_PERMISSIONS.propose_order_delivery;
  readonly undoable = true;

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly orders: OrdersService,
    private readonly manualOrders: ManualOrdersService,
    private readonly customers: AdminCustomersService,
    private readonly locationAccess: LocationAccessService,
    private readonly cache: CacheService,
  ) {}

  private async state(companyId: string, orderId: string) {
    const [o] = await this.db
      .select({
        status: orders.status,
        channel: orders.channel,
        soldAtTill: orders.soldAtTill,
        customerId: orders.customerId,
        type: orders.deliveryMethodType,
        pickupLocationId: orders.pickupLocationId,
        label: orders.shippingMethodLabel,
        fee: orders.shippingTotal,
        shippingAddress: orders.shippingAddress,
        billingAddress: orders.billingAddress,
      })
      .from(orders)
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .execute();
    if (!o) return null;
    return {
      ...o,
      fee: Number(o.fee ?? 0),
      addressLine: orderAddressLine(o.shippingAddress),
    };
  }

  async prepare(
    args: Record<string, unknown>,
    scope: ActionScope,
  ): Promise<Prepared> {
    const ref = args.order ?? args.orderId;
    if (!ref) return { error: 'Which order? Pass order: its number or id.' };
    const { found, missing } = await findOrders(this.db, scope, [ref]);
    if (missing.length || !found.length) {
      return {
        error: ordersRefError(missing.length ? missing : [String(ref)]),
      };
    }
    const order = found[0];
    if (!(await canActOnOrder(this.locationAccess, scope, order))) {
      return {
        error: `${order.orderNumber} is at a location this person doesn't work at, so they can't change it.`,
      };
    }
    const now = await this.state(scope.companyId, order.id);
    if (!now) return { error: ordersRefError([String(ref)]) };
    if (order.status === 'cancelled') {
      return {
        error: `${order.orderNumber} is cancelled, so its delivery stays.`,
      };
    }
    const currency = order.currency;

    const typeArg = deliveryTypeArg(args.method ?? args.deliveryMethod);
    if (typeArg && typeof typeArg === 'object') return typeArg;
    const feeArg = numberArg(args.fee ?? args.deliveryFee);
    if (feeArg !== undefined && !(feeArg >= 0)) {
      return { error: 'A delivery fee is 0 or more.' };
    }
    let type: DeliveryType | null = typeArg ?? null;
    if ((type === 'pickup' || type === 'in_store') && feeArg) {
      return {
        error:
          'Pickup and in-store orders carry no delivery fee. For a fee, make it delivery.',
      };
    }
    // A fee means it's delivered, as the order page's fee editor has it.
    if (!type && feeArg && now.type !== 'shipping') type = 'shipping';

    let pickupLocationId: string | null = null;
    let pickupName: string | null = null;
    if (type === 'pickup') {
      const pick = await pickPickup(this.db, scope, args.pickupLocation);
      if ('error' in pick) return pick;
      pickupLocationId = pick.id;
      pickupName = pick.name;
    }

    // The fee it ends with: what was given for delivery, nothing for
    // pickup or in store, else what it has.
    const typeAfter = type ?? now.type;
    const feeAfter =
      typeAfter === 'pickup' || typeAfter === 'in_store'
        ? 0
        : (feeArg ?? now.fee);
    const fee = feeAfter !== now.fee ? feeAfter : null;
    if (fee !== null && FEE_LOCKED.includes(order.status)) {
      return {
        error:
          order.status === 'paid'
            ? `${order.orderNumber} is paid, so its delivery fee can't change any more.`
            : `${order.orderNumber} is ${statusLabel(order.status)}, so its delivery fee can't change.`,
      };
    }

    let address: AddressIn | null = null;
    if (args.address) {
      if (!now.customerId) {
        return {
          error: `${order.orderNumber} has no customer, and an address is saved on its customer. Add the customer on the order page first.`,
        };
      }
      if (isFinishedOrder(order.status) || now.soldAtTill) {
        return {
          error: `${order.orderNumber} is a finished sale, so its address stays as it was.`,
        };
      }
      const parsed = await addressArg(this.db, scope.companyId, args.address);
      if (parsed && 'error' in parsed) return parsed;
      address = parsed;
      if (address && addressLine(address) === now.addressLine) address = null;
    }

    const sameType =
      !type ||
      (type === now.type &&
        (type !== 'pickup' || pickupLocationId === now.pickupLocationId));
    if (sameType && fee === null && !address) {
      return {
        error: `Nothing to change: ${order.orderNumber} is already ${describeDelivery(now.type, now.label, now.fee, currency)}${now.addressLine !== '—' ? `, to ${now.addressLine}` : ''}. Pass method (delivery, pickup or in_store), fee, pickupLocation or address.`,
      };
    }

    const rows: PreviewRow[] = [];
    const href = `/sales/orders/${order.id}`;
    const labelAfter =
      typeAfter === 'pickup'
        ? `Pickup - ${pickupName ?? ''}`.trim()
        : typeAfter === 'shipping' && now.type === 'shipping'
          ? now.label
          : null;
    if (!sameType || fee !== null) {
      rows.push({
        label: 'Delivery',
        before: describeDelivery(now.type, now.label, now.fee, currency),
        after: describeDelivery(typeAfter, labelAfter, feeAfter, currency),
        href,
      });
    }
    if (address) {
      rows.push({
        label: 'Deliver to',
        before: now.addressLine,
        after: addressLine(address),
        href,
      });
    }

    const warnings: string[] = [];
    if (fee !== null && now.fee > 0 && feeAfter === 0) {
      warnings.push(`The ${money(now.fee, currency)} delivery fee comes off.`);
    }
    if (address && (typeAfter === 'pickup' || typeAfter === 'in_store')) {
      warnings.push(
        `It's ${typeAfter === 'pickup' ? 'a pickup' : 'an in-store'} order, so the address is only kept on record.`,
      );
    }
    if (address) {
      warnings.push('The address is saved on the customer too.');
    }
    if (typeAfter === 'shipping' && !address && now.addressLine === '—') {
      warnings.push(
        `${order.orderNumber} has no delivery address yet: give one to add it.`,
      );
    }

    return {
      title: `Delivery for ${order.orderNumber}`,
      params: {
        orderId: order.id,
        orderNumber: order.orderNumber,
        currency,
        customerId: now.customerId,
        statusBefore: order.status,
        before: {
          type: now.type,
          pickupLocationId: now.pickupLocationId,
          label: now.label,
          fee: now.fee,
          addressLine: now.addressLine,
          shippingAddress: now.shippingAddress,
          billingAddress: now.billingAddress,
        },
        type: sameType ? null : type,
        pickupLocationId,
        pickupName,
        fee,
        address,
      } satisfies DeliveryParams,
      preview: {
        summary: [order.customerName, statusLabel(order.status)]
          .filter(Boolean)
          .join(' · '),
        rows,
        warnings,
      },
    };
  }

  private async assertAllowed(
    p: DeliveryParams,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const { found } = await findOrders(this.db, scope, [p.orderId]);
    const order = found[0];
    if (!order) throw new ActionRefused(`${p.orderNumber} no longer exists.`);
    if (
      !(await canActOnOrder(
        this.locationAccess,
        { userId: actor.user.id, permissions: actor.user.permissions },
        order,
      ))
    ) {
      throw new ActionRefused(
        `${p.orderNumber} is at a location you don't work at.`,
      );
    }
    const now = await this.state(scope.companyId, p.orderId);
    if (!now) throw new ActionRefused(`${p.orderNumber} no longer exists.`);
    return now;
  }

  async apply(
    params: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const p = params as DeliveryParams;
    const now = await this.assertAllowed(p, scope, actor);
    if (
      now.status !== p.statusBefore ||
      now.type !== p.before.type ||
      now.fee !== p.before.fee ||
      now.pickupLocationId !== p.before.pickupLocationId ||
      now.addressLine !== p.before.addressLine
    ) {
      throw new ActionRefused(
        `${p.orderNumber}'s delivery changed since this card was made, so nothing was changed. Ask again for a fresh card.`,
      );
    }
    const companyId = scope.companyId;
    const user = actor.user;

    if (p.address && p.customerId) {
      const addressId = await savedAddressFor(
        this.db,
        this.customers,
        companyId,
        p.customerId,
        p.address,
        user.id,
      );
      await this.orders.updateCustomerAndShipping(
        companyId,
        p.orderId,
        { customerId: p.customerId, shippingAddressId: addressId },
        user,
        actor.ip,
      );
      await this.manualOrders.syncInvoiceCustomer(companyId, p.orderId);
    }

    if (p.type || p.fee !== null) {
      // updateCustomerAndShipping makes an undecided order a delivery.
      const current = p.address
        ? ((await this.state(companyId, p.orderId))?.type ?? p.before.type)
        : p.before.type;
      const type = (p.type ?? current ?? 'shipping') as DeliveryType;
      const { feeChanged } = await this.orders.setDelivery(
        companyId,
        p.orderId,
        {
          type,
          ...(type === 'pickup'
            ? { pickupLocationId: p.pickupLocationId }
            : {}),
          ...(type === 'shipping'
            ? {
                methodLabel:
                  p.before.type === 'shipping' ? p.before.label : null,
                ...(p.fee !== null ? { fee: p.fee } : {}),
              }
            : {}),
        },
        user,
        actor.ip,
      );
      if (feeChanged) {
        await this.manualOrders.syncInvoiceAfterItems(companyId, p.orderId, {
          actorUserId: actor.user.id,
        });
      }
    }

    const after = await this.state(companyId, p.orderId);
    return {
      orderId: p.orderId,
      after: {
        type: after?.type ?? null,
        pickupLocationId: after?.pickupLocationId ?? null,
        fee: after?.fee ?? 0,
        addressLine: after?.addressLine ?? '—',
      },
    };
  }

  async undo(
    params: Record<string, unknown>,
    result: Record<string, unknown>,
    scope: { companyId: string; storeId: string },
    actor: ActionActor,
  ) {
    const p = params as DeliveryParams;
    const now = await this.assertAllowed(p, scope, actor);
    const after = result.after as Omit<DeliveryState, 'label'>;
    if (
      now.status !== p.statusBefore ||
      now.type !== after.type ||
      now.fee !== after.fee ||
      now.pickupLocationId !== after.pickupLocationId ||
      now.addressLine !== after.addressLine
    ) {
      throw new ActionRefused(
        `${p.orderNumber}'s delivery changed again since, so it stays as it is now.`,
      );
    }
    const companyId = scope.companyId;
    const feeChanged = now.fee !== p.before.fee;
    if (feeChanged) {
      await this.orders.updateShippingFee(
        companyId,
        p.orderId,
        p.before.fee,
        actor.user,
        actor.ip,
      );
    }
    // The method and address as they were, which may be "not set": the
    // order page has no way back to that, so it's written here.
    await this.db.transaction(async (tx) => {
      await tx
        .update(orders)
        .set({
          deliveryMethodType: p.before.type,
          pickupLocationId: p.before.pickupLocationId,
          shippingMethodLabel: p.before.label,
          ...(p.address
            ? {
                shippingAddress: p.before.shippingAddress as never,
                billingAddress: p.before.billingAddress as never,
              }
            : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(orders.companyId, companyId), eq(orders.id, p.orderId)))
        .execute();
      await tx.insert(orderEvents).values({
        companyId,
        orderId: p.orderId,
        type: 'delivery_updated',
        actorUserId: actor.user.id,
        ipAddress: actor.ip ?? null,
        message: `Delivery put back to ${describeDelivery(p.before.type, p.before.label, p.before.fee, p.currency)}${p.address ? `, to ${p.before.addressLine}` : ''}`,
      });
    });
    await this.cache.bumpCompanyVersion(companyId);
    if (feeChanged) {
      await this.manualOrders.syncInvoiceAfterItems(companyId, p.orderId, {
        actorUserId: actor.user.id,
      });
    }
    if (p.address) {
      await this.manualOrders.syncInvoiceCustomer(companyId, p.orderId);
    }
    return { restored: 1, skipped: 0 };
  }
}
