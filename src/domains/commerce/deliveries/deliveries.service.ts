import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  aliasedTable,
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  checkouts,
  customers,
  deliveryEvents,
  inventoryLocations,
  orderCustomItems,
  orderDeliveries,
  orderEvents,
  orderItems,
  orders,
  productImages,
  productVariants,
  products,
  stores,
  users,
  type DeliveryFailedReason,
  type DeliveryStatus,
  type DeliveryStep,
  type DeliveryStepSource,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { ALL_LOCATIONS_PERMISSION } from 'src/domains/auth/services/user-locations.service';
import { NotificationsService } from 'src/domains/notification/in-app/notifications.service';
import { NotificationPreferencesService } from 'src/domains/notification/preferences/notification-preferences.service';
import { DeliveryEmailsService } from 'src/domains/notification/email/services/delivery-emails.service';
import type { NotificationType } from 'src/domains/notification/input/create-notification.type';
import { StoresService } from '../stores/stores.service';
import { CompanySubscriptionsService } from 'src/domains/subscriptions/services/company-subscriptions.service';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import { planHasFeature } from 'src/domains/subscriptions/plan-features.map';
import { isSubscriptionUsable } from 'src/domains/subscriptions/subscription-status.util';
import { describeBundlePicks } from 'src/domains/catalog/utils/bundle-selections';
import {
  MAX_CODE_ATTEMPTS,
  FAILED_REASONS,
  OPEN_STATUSES,
  addressLine,
  areaOf,
  deliveryNeed,
  isFailedReason,
  isOpen,
  mayDeliverFromPacked,
  proofFromPacked,
  whoTakesIt,
} from './delivery-rules';
import { courierLabel, type CourierChoice } from './tracking/couriers';
import {
  ensureTrackingCode,
  formatTrackingCode,
} from './tracking/tracking-code';
import {
  deliveryCodeMatches,
  hashDeliveryCode,
  newDeliveryCode,
} from './delivery-code';

/** Who is acting: the signed-in person. */
export type DeliveryActor = {
  id: string;
  companyId: string;
  permissions?: string[];
  firstName?: string | null;
  lastName?: string | null;
};

export type DeliveryTab = 'new' | 'mine' | 'riders' | 'done';

/** How the store has riders confirm a delivery (stores.delivery_proof). */
export type DeliveryProof = 'tap' | 'photo' | 'code';

const defaultImages = aliasedTable(productImages, 'default_images');
const riders = aliasedTable(users, 'riders');

/** A rider may send the code again once a minute. */
const RESEND_GAP_MS = 60_000;

const can = (actor: DeliveryActor, permission: string) =>
  !!actor.permissions?.includes(permission);

/** The role that looks after deliveries at its locations. */
const LOGISTICS_ROLE = 'logistics_officer';

/**
 * Roles offered when the office gives a delivery to someone. Logistics
 * Officers only for now, not every owner and manager who could take one;
 * a dedicated rider role would join this list.
 */
const RIDER_ROLES = [LOGISTICS_ROLE];

/** A delivery back with the store's riders: no courier. */
const NO_COURIER = {
  carriedBy: 'rider' as const,
  courier: null,
  courierName: null,
  courierRef: null,
};

/** The courier's fields for a delivery going with one. */
const withCourier = (c: CourierChoice) => ({
  carriedBy: 'courier' as const,
  courier: c.courier,
  courierName: c.courierName,
  courierRef: c.courierRef,
});

/** The courier carrying it, for the admin and the shopper. */
const courierOf = (d: {
  carriedBy: string;
  courier: string | null;
  courierName: string | null;
  courierRef: string | null;
}) =>
  d.carriedBy === 'courier' && d.courier
    ? {
        key: d.courier,
        name: courierLabel(d.courier, d.courierName),
        ref: d.courierRef ?? null,
      }
    : null;

const nameOf = (u: { firstName?: string | null; lastName?: string | null }) =>
  [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || null;

/** Who has a delivery: a rider with an account, or one the office named. */
const riderOf = (
  d: { assignedUserId: string | null; riderName: string | null },
  name: { firstName?: string | null; lastName?: string | null },
) =>
  d.assignedUserId
    ? { id: d.assignedUserId, name: nameOf(name) }
    : d.riderName
      ? { id: null, name: d.riderName }
      : null;

/**
 * Deliveries by the company's own riders (docs/deliveries/plan.md). One
 * per order going to an address. The order's own steps (paid, sent for
 * dispatch, packed, cancelled) open, ready and call off its delivery
 * through syncForOrder; riders and managers move it on from there.
 */
@Injectable()
export class DeliveriesService {
  private readonly logger = new Logger(DeliveriesService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly aws: AwsService,
    private readonly notifications: NotificationsService,
    private readonly prefs: NotificationPreferencesService,
    private readonly emails: DeliveryEmailsService,
    private readonly stores: StoresService,
    private readonly subscriptions: CompanySubscriptionsService,
    private readonly settings: CompanySettingsService,
  ) {}

  // ───────────────────────────────────────────────────────────────────
  // Following the order
  // ───────────────────────────────────────────────────────────────────

  /**
   * Makes the order's delivery match the order: opens one when it needs
   * delivery, marks it packed, calls it off when the order is cancelled,
   * refunded or no longer going to an address. Safe to call any number of
   * times, from any event. Returns the delivery, if there is one.
   */
  async syncForOrder(
    companyId: string,
    orderId: string,
    actorId: string | null = null,
  ) {
    const [order] = await this.db
      .select({
        id: orders.id,
        storeId: orders.storeId,
        status: orders.status,
        deliveryMethodType: orders.deliveryMethodType,
        paidAt: orders.paidAt,
        locationId: orders.originInventoryLocationId,
      })
      .from(orders)
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .limit(1)
      .execute();
    if (!order) return null;

    const need = deliveryNeed(order);
    const existing = await this.findByOrder(companyId, orderId);

    if (!existing) {
      if (need.kind !== 'open') return null;
      if (!(await this.deliversAt(companyId, order.storeId))) return null;
      const now = new Date();
      const [created] = await this.db
        .insert(orderDeliveries)
        .values({
          companyId,
          storeId: order.storeId,
          orderId,
          locationId: order.locationId ?? null,
          status: need.packed ? 'ready' : 'waiting',
          packedAt: need.packed ? now : null,
        })
        .onConflictDoNothing({ target: orderDeliveries.orderId })
        .returning()
        .execute();
      // Someone else made it first.
      if (!created) return this.findByOrder(companyId, orderId);

      await this.event(companyId, orderId, 'delivery_created', actorId, {
        message: need.packed
          ? 'Ready for delivery'
          : 'Needs delivery: waiting to be packed',
        deliveryId: created.id,
      });
      if (need.packed) await this.step(created, 'packed', 'system');
      void this.alertNew(created.id, actorId);
      return created;
    }

    if (need.kind === 'cancel') {
      if (!isOpen(existing.status)) return existing;
      const [cancelled] = await this.db
        .update(orderDeliveries)
        .set({
          status: 'cancelled',
          codeHash: null,
          updatedAt: new Date(),
        })
        .where(this.isAt(existing.id, OPEN_STATUSES))
        .returning()
        .execute();
      if (!cancelled) return this.findByOrder(companyId, orderId);
      await this.event(companyId, orderId, 'delivery_cancelled', actorId, {
        message:
          order.deliveryMethodType !== 'shipping'
            ? 'Delivery called off: the order is no longer for delivery'
            : 'Delivery called off: the order was cancelled',
        deliveryId: existing.id,
      });
      if (existing.assignedUserId && existing.assignedUserId !== actorId) {
        this.notify(
          companyId,
          [existing.assignedUserId],
          existing.storeId,
          'delivery_cancelled',
          `Delivery ${await this.orderNumber(orderId)} called off`,
          existing.status === 'out'
            ? 'The order was changed while you had it. Bring it back.'
            : "The order was changed, so there's nothing to deliver.",
          existing,
        );
      }
      return cancelled;
    }

    if (need.kind !== 'open') return existing;

    // Called off earlier (say changed to Pickup), now for delivery again.
    if (existing.status === 'cancelled') {
      if (!(await this.deliversAt(companyId, order.storeId))) return existing;
      const [reopened] = await this.db
        .update(orderDeliveries)
        .set({
          status: need.packed ? 'ready' : 'waiting',
          packedAt: need.packed ? new Date() : null,
          locationId: order.locationId ?? null,
          assignedUserId: null,
          riderName: null,
          ...NO_COURIER,
          claimedAt: null,
          outAt: null,
          codeHash: null,
          codeAttempts: 0,
          codeSentAt: null,
          updatedAt: new Date(),
        })
        .where(this.isAt(existing.id, ['cancelled']))
        .returning()
        .execute();
      if (!reopened) return this.findByOrder(companyId, orderId);
      await this.event(companyId, orderId, 'delivery_created', actorId, {
        message: 'Needs delivery again',
        deliveryId: existing.id,
      });
      if (need.packed) await this.step(reopened, 'packed', 'system');
      void this.alertNew(existing.id, actorId);
      return reopened;
    }

    const patch: Partial<typeof orderDeliveries.$inferInsert> = {};
    if (need.packed && existing.status === 'waiting') {
      patch.status = 'ready';
      patch.packedAt = new Date();
    }
    // Dispatch cancelled: back to waiting until it's packed again.
    if (!need.packed && existing.status === 'ready' && existing.packedAt) {
      patch.status = 'waiting';
      patch.packedAt = null;
    }
    // Not taken out yet, and the order now leaves from somewhere else.
    if (
      (existing.status === 'waiting' || existing.status === 'ready') &&
      (order.locationId ?? null) !== (existing.locationId ?? null)
    ) {
      patch.locationId = order.locationId ?? null;
    }
    if (!Object.keys(patch).length) return existing;

    const [updated] = await this.db
      .update(orderDeliveries)
      .set({ ...patch, updatedAt: new Date() })
      .where(this.isAt(existing.id, [existing.status]))
      .returning()
      .execute();
    if (!updated) return this.findByOrder(companyId, orderId);

    if (patch.status === 'ready') {
      await this.event(companyId, orderId, 'delivery_ready', actorId, {
        message: 'Packed and ready for delivery',
        deliveryId: existing.id,
      });
      await this.step(updated, 'packed', 'system');
      void this.alertReady(updated, actorId);
    }
    return updated;
  }

  /**
   * A manager opens a delivery by hand, for an order that needs one but
   * has none: orders from before deliveries, or paid in a way that didn't
   * say so.
   */
  async start(actor: DeliveryActor, orderId: string) {
    const [order] = await this.db
      .select({ storeId: orders.storeId })
      .from(orders)
      .where(and(eq(orders.companyId, actor.companyId), eq(orders.id, orderId)))
      .limit(1)
      .execute();
    if (order && !(await this.deliversAt(actor.companyId, order.storeId))) {
      throw new BadRequestException(
        'Deliveries is off for this store. Turn it on in Plugins › Deliveries.',
      );
    }
    const delivery = await this.syncForOrder(
      actor.companyId,
      orderId,
      actor.id,
    );
    if (!delivery || !isOpen(delivery.status)) {
      throw new BadRequestException(
        'This order doesn’t need delivery: it has to be for Delivery, and paid or sent for dispatch.',
      );
    }
    return this.get(actor, delivery.id);
  }

  /**
   * Sent for dispatch. A delivery that opens now has already told people
   * it needs delivery; one that was open tells whoever oversees it (and
   * its rider) that it's being packed.
   */
  async onDispatchRequested(
    companyId: string,
    orderId: string,
    actorId: string | null,
  ) {
    const before = await this.findByOrder(companyId, orderId);
    const d = await this.syncForOrder(companyId, orderId, actorId);
    if (!d || !before || !isOpen(before.status) || !isOpen(d.status)) return;
    void this.alertDispatch(d, actorId);
  }

  // ───────────────────────────────────────────────────────────────────
  // Reading
  // ───────────────────────────────────────────────────────────────────

  /**
   * The Deliveries page. new: open and nobody has it. mine: yours.
   * riders (managers): open and someone has it. done: delivered or called
   * off in the last 30 days, yours unless you manage deliveries.
   */
  async list(
    actor: DeliveryActor,
    opts: { tab: DeliveryTab; storeId?: string; riderId?: string },
  ) {
    const manager = can(actor, 'deliveries.manage');
    const scope = this.visibleTo(actor);
    const base = and(
      eq(orderDeliveries.companyId, actor.companyId),
      opts.storeId ? eq(orderDeliveries.storeId, opts.storeId) : undefined,
      scope,
    );

    const open = inArray(orderDeliveries.status, OPEN_STATUSES);
    const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
    const tabWhere: Record<DeliveryTab, SQL | undefined> = {
      new: and(
        open,
        isNull(orderDeliveries.assignedUserId),
        isNull(orderDeliveries.riderName),
      ),
      mine: and(open, eq(orderDeliveries.assignedUserId, actor.id)),
      riders: and(
        open,
        sql`(${orderDeliveries.assignedUserId} is not null or ${orderDeliveries.riderName} is not null)`,
        opts.riderId
          ? eq(orderDeliveries.assignedUserId, opts.riderId)
          : undefined,
      ),
      done: and(
        inArray(orderDeliveries.status, ['delivered', 'cancelled']),
        gte(orderDeliveries.updatedAt, since),
        manager
          ? opts.riderId
            ? eq(orderDeliveries.assignedUserId, opts.riderId)
            : undefined
          : or(
              eq(orderDeliveries.assignedUserId, actor.id),
              eq(orderDeliveries.deliveredByUserId, actor.id),
            ),
      ),
    };
    const tab: DeliveryTab =
      opts.tab === 'riders' && !manager ? 'mine' : opts.tab;

    const rows = await this.db
      .select({
        delivery: orderDeliveries,
        orderNumber: orders.orderNumber,
        orderStatus: orders.status,
        paidAt: orders.paidAt,
        trackingCode: orders.trackingCode,
        shippingAddress: orders.shippingAddress,
        customerName: customers.displayName,
        locationName: inventoryLocations.name,
        riderFirstName: riders.firstName,
        riderLastName: riders.lastName,
        itemCount: sql<number>`(
          coalesce((select sum(oi.quantity) from order_items oi where oi.order_id = ${orderDeliveries.orderId}), 0)
          + coalesce((select sum(oc.quantity) from order_custom_items oc where oc.order_id = ${orderDeliveries.orderId}), 0)
        )`,
      })
      .from(orderDeliveries)
      .innerJoin(orders, eq(orders.id, orderDeliveries.orderId))
      .leftJoin(
        customers,
        and(
          eq(customers.companyId, actor.companyId),
          eq(customers.id, orders.customerId),
        ),
      )
      .leftJoin(
        inventoryLocations,
        eq(inventoryLocations.id, orderDeliveries.locationId),
      )
      .leftJoin(riders, eq(riders.id, orderDeliveries.assignedUserId))
      .where(and(base, tabWhere[tab]))
      .orderBy(
        tab === 'done'
          ? desc(orderDeliveries.updatedAt)
          : asc(orderDeliveries.createdAt),
      )
      .limit(tab === 'done' ? 100 : 200)
      .execute();

    const counts = await this.db
      .select({
        new: sql<number>`count(*) filter (where ${tabWhere.new})`,
        mine: sql<number>`count(*) filter (where ${tabWhere.mine})`,
        riders: sql<number>`count(*) filter (where ${and(open, sql`(${orderDeliveries.assignedUserId} is not null or ${orderDeliveries.riderName} is not null)`)})`,
      })
      .from(orderDeliveries)
      .where(base)
      .execute()
      .then((r) => r[0]);

    // Deliveries from before tracking numbers get theirs the first time
    // the list shows them, one at a time (once per order, ever).
    const codes = new Map<string, string | null>();
    for (const r of rows) {
      codes.set(
        r.delivery.orderId,
        r.trackingCode
          ? formatTrackingCode(r.trackingCode)
          : await this.trackingCodeFor(actor.companyId, r.delivery.orderId),
      );
    }

    return {
      tab,
      counts: {
        new: Number(counts?.new ?? 0),
        mine: Number(counts?.mine ?? 0),
        riders: manager ? Number(counts?.riders ?? 0) : null,
      },
      items: rows.map((r) => ({
        id: r.delivery.id,
        orderId: r.delivery.orderId,
        orderNumber: r.orderNumber,
        status: r.delivery.status,
        packed: !!r.delivery.packedAt,
        paid: !!r.paidAt,
        area: areaOf(r.shippingAddress),
        trackingCode: codes.get(r.delivery.orderId) ?? null,
        customerName:
          nameOf({
            firstName: r.shippingAddress?.firstName,
            lastName: r.shippingAddress?.lastName,
          }) ??
          r.customerName ??
          null,
        itemCount: Number(r.itemCount ?? 0),
        locationName: r.locationName ?? null,
        rider: riderOf(r.delivery, {
          firstName: r.riderFirstName,
          lastName: r.riderLastName,
        }),
        isMine: r.delivery.assignedUserId === actor.id,
        courier: courierOf(r.delivery),
        failedReason: r.delivery.failedReason ?? null,
        failedCount: r.delivery.failedCount,
        verifiedBy: r.delivery.verifiedBy ?? null,
        flagged: !!r.delivery.flaggedAt && !r.delivery.reviewedAt,
        createdAt: r.delivery.createdAt,
        outAt: r.delivery.outAt,
        deliveredAt: r.delivery.deliveredAt,
        updatedAt: r.delivery.updatedAt,
      })),
    };
  }

  /**
   * One delivery, with what a rider needs: the items (no prices), the
   * customer's name, phone and address, and whether it's paid.
   */
  async get(actor: DeliveryActor, deliveryId: string) {
    const d = await this.loadVisible(actor, deliveryId);
    const companyId = actor.companyId;

    const [row] = await this.db
      .select({
        orderNumber: orders.orderNumber,
        orderStatus: orders.status,
        paidAt: orders.paidAt,
        shippingAddress: orders.shippingAddress,
        shippingMethodLabel: orders.shippingMethodLabel,
        customerName: customers.displayName,
        customerPhone: customers.phone,
        locationName: inventoryLocations.name,
        storeName: stores.name,
        deliveryProof: stores.deliveryProof,
        riderFirstName: riders.firstName,
        riderLastName: riders.lastName,
      })
      .from(orders)
      .leftJoin(
        customers,
        and(
          eq(customers.companyId, companyId),
          eq(customers.id, orders.customerId),
        ),
      )
      .leftJoin(
        inventoryLocations,
        eq(inventoryLocations.id, d.locationId as any),
      )
      .leftJoin(stores, eq(stores.id, orders.storeId))
      .leftJoin(riders, eq(riders.id, d.assignedUserId as any))
      .where(and(eq(orders.companyId, companyId), eq(orders.id, d.orderId)))
      .limit(1)
      .execute();
    if (!row) throw new NotFoundException('Delivery not found');

    const address = (row.shippingAddress ?? {}) as Record<string, any>;
    const [items, history, proofPhotoUrl] = await Promise.all([
      this.itemsOf(companyId, d.orderId),
      this.history(companyId, d.orderId, d.id),
      d.proofPhotoKey
        ? this.aws.getSignedUrl(d.proofPhotoKey, 600).catch(() => null)
        : Promise.resolve(null),
    ]);

    const isMine = d.assignedUserId === actor.id;
    const manager = can(actor, 'deliveries.manage');
    const held = !!d.assignedUserId || !!d.riderName;

    return {
      id: d.id,
      orderId: d.orderId,
      orderNumber: row.orderNumber,
      storeId: d.storeId,
      storeName: row.storeName ?? null,
      status: d.status,
      packed: !!d.packedAt,
      packedAt: d.packedAt,
      paid: !!row.paidAt,
      locationId: d.locationId,
      locationName: row.locationName ?? null,
      rider: riderOf(d, {
        firstName: row.riderFirstName,
        lastName: row.riderLastName,
      }),
      isMine,
      courier: courierOf(d),
      trackingCode: row.trackingCode
        ? formatTrackingCode(row.trackingCode)
        : await this.trackingCodeFor(companyId, d.orderId),
      // How the store confirms deliveries, and whether this one has a
      // code (it went out while the store used codes).
      proof: (row.deliveryProof ?? 'tap') as DeliveryProof,
      hasCode: !!d.codeHash,
      customer: {
        name:
          nameOf({
            firstName: address.firstName,
            lastName: address.lastName,
          }) ??
          row.customerName ??
          null,
        phone: address.phone || row.customerPhone || null,
      },
      address: {
        line1: address.address1 ?? null,
        line2: address.address2 ?? null,
        city: address.city ?? null,
        state: address.state ?? null,
        country: address.country ?? null,
        oneLine: addressLine(address),
      },
      area: areaOf(address),
      methodLabel: row.shippingMethodLabel ?? null,
      items,
      claimedAt: d.claimedAt,
      outAt: d.outAt,
      deliveredAt: d.deliveredAt,
      codeSentAt: d.codeSentAt,
      codeTriesLeft: Math.max(0, MAX_CODE_ATTEMPTS - d.codeAttempts),
      verifiedBy: d.verifiedBy ?? null,
      receiverName: d.receiverName ?? null,
      proofPhotoUrl,
      flagged: !!d.flaggedAt && !d.reviewedAt,
      reviewedAt: d.reviewedAt,
      failedReason: d.failedReason ?? null,
      failedReasonLabel: d.failedReason ? FAILED_REASONS[d.failedReason] : null,
      failedAt: d.failedAt,
      failedCount: d.failedCount,
      note: d.note ?? null,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
      history,
      can: {
        claim:
          can(actor, 'deliveries.take') &&
          !held &&
          (d.status === 'waiting' || d.status === 'ready'),
        release:
          (isMine || manager) &&
          held &&
          (d.status === 'waiting' || d.status === 'ready'),
        // Yours, nobody's (taking it out claims it), or, for a manager,
        // anyone's: the office can send it out for a rider.
        goOut:
          d.status === 'ready' &&
          (isMine || manager || (can(actor, 'deliveries.take') && !held)),
        // The rider who has it, or the office on their behalf.
        finish: (isMine || manager) && d.status === 'out',
        resendCode: (isMine || manager) && d.status === 'out' && !!d.codeHash,
        assign: manager && isOpen(d.status),
        cancel: manager && isOpen(d.status),
        review: manager && !!d.flaggedAt && !d.reviewedAt,
      },
    };
  }

  /** The order page's panel: the delivery, if the order has one. */
  async getForOrder(actor: DeliveryActor, orderId: string) {
    const d = await this.findByOrder(actor.companyId, orderId);
    if (!d) return null;
    return this.get(
      {
        ...actor,
        permissions: [...(actor.permissions ?? []), ALL_LOCATIONS_PERMISSION],
      },
      d.id,
    );
  }

  /**
   * Who the office can give this delivery to: Logistics Officers
   * (RIDER_ROLES) who work at its location, plus whoever has it now, so
   * the picker can show them.
   */
  async ridersFor(actor: DeliveryActor, deliveryId: string) {
    const d = await this.loadVisible(actor, deliveryId);
    const rows = await this.db.execute(sql`
      select distinct u.id, u.first_name, u.last_name
        from users u
        join company_roles r on r.id = u.company_role_id
                            and r.company_id = u.company_id
       where u.company_id = ${actor.companyId}
         and u.is_active
         and (
           u.id = ${d.assignedUserId}::uuid
           or (
             r.name in (${sql.join(
               RIDER_ROLES.map((role) => sql`${role}`),
               sql`, `,
             )})
             and (
               ${d.locationId}::uuid is null
               or exists (select 1 from user_locations ul
                           where ul.user_id = u.id and ul.location_id = ${d.locationId})
               or exists (select 1 from company_role_permissions crp2
                            join permissions p2 on p2.id = crp2.permission_id
                           where crp2.company_role_id = u.company_role_id
                             and p2.key = ${ALL_LOCATIONS_PERMISSION})
             )
           )
         )
       order by u.first_name, u.last_name`);
    const list = ((rows as any).rows ?? rows) as {
      id: string;
      first_name: string | null;
      last_name: string | null;
    }[];
    return list.map((r) => ({
      id: r.id,
      name: nameOf({ firstName: r.first_name, lastName: r.last_name }),
    }));
  }

  // ───────────────────────────────────────────────────────────────────
  // A rider's steps
  // ───────────────────────────────────────────────────────────────────

  /** "I'll take it". Allowed before it's packed. */
  async claim(actor: DeliveryActor, deliveryId: string) {
    const d = await this.loadVisible(actor, deliveryId);
    if (d.assignedUserId === actor.id) return this.get(actor, deliveryId);
    if (d.assignedUserId || d.riderName) {
      throw new BadRequestException(
        'Someone else has already taken this delivery.',
      );
    }
    const [updated] = await this.db
      .update(orderDeliveries)
      .set({
        assignedUserId: actor.id,
        claimedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          this.isAt(d.id, ['waiting', 'ready']),
          isNull(orderDeliveries.assignedUserId),
          isNull(orderDeliveries.riderName),
        ),
      )
      .returning()
      .execute();
    if (!updated) {
      throw new BadRequestException(
        'Someone else has just taken this delivery.',
      );
    }
    await this.event(actor.companyId, d.orderId, 'delivery_claimed', actor.id, {
      message: `${nameOf(actor) ?? 'A rider'} took the delivery`,
      deliveryId: d.id,
    });
    return this.get(actor, deliveryId);
  }

  /** Give it back to the queue, before going out. */
  async release(actor: DeliveryActor, deliveryId: string) {
    const d = await this.loadVisible(actor, deliveryId);
    const manager = can(actor, 'deliveries.manage');
    if (d.assignedUserId !== actor.id && !manager) {
      throw new ForbiddenException('This delivery isn’t yours.');
    }
    const [updated] = await this.db
      .update(orderDeliveries)
      .set({
        assignedUserId: null,
        riderName: null,
        ...NO_COURIER,
        claimedAt: null,
        updatedAt: new Date(),
      })
      .where(this.isAt(d.id, ['waiting', 'ready']))
      .returning()
      .execute();
    if (!updated) {
      throw new BadRequestException(
        'It’s already out, so it can’t go back to the queue.',
      );
    }
    await this.event(
      actor.companyId,
      d.orderId,
      'delivery_released',
      actor.id,
      {
        message: 'Delivery put back in the queue',
        deliveryId: d.id,
      },
    );
    void this.alertNew(d.id, actor.id);
    return this.get(actor, deliveryId);
  }

  /**
   * Out for delivery. Who takes it:
   * - the rider who has it, or a rider taking it from the queue (this
   *   claims it, so a rider's whole job is "I'm taking it", then
   *   "Delivered");
   * - or, for a manager, anyone: a rider (riderId), someone without an
   *   account (riderName), or whoever already has it. The office can run a
   *   delivery for riders who never open the admin.
   *
   * Stores that confirm with the customer's code (delivery_proof 'code')
   * get the code made and emailed here; without an email there's no
   * code, and the rider uses the photo and name at the door. Other stores
   * send no code, just the "on its way" email.
   */
  async goOut(
    actor: DeliveryActor,
    deliveryId: string,
    opts: {
      riderId?: string | null;
      riderName?: string | null;
      /** A courier instead of a rider: run by the office like a named rider. */
      courier?: CourierChoice | null;
    } = {},
  ) {
    const d = await this.loadVisible(actor, deliveryId);
    const courier = opts.courier ?? null;
    if (d.status === 'waiting') {
      throw new BadRequestException(
        'It isn’t packed yet. Go once the warehouse has confirmed it.',
      );
    }
    const manager = can(actor, 'deliveries.manage');

    const { forOther, heldByOther, ...holder } = whoTakesIt({
      actorId: actor.id,
      assignedUserId: d.assignedUserId,
      riderName: d.riderName,
      riderId: courier ? null : opts.riderId,
      named: courier ? courier.label : opts.riderName,
    });
    if (forOther && !manager) {
      throw new ForbiddenException(
        heldByOther
          ? 'Someone else has this delivery.'
          : 'Only managers can send it out with someone else.',
      );
    }
    if (!forOther && !can(actor, 'deliveries.take')) {
      throw new ForbiddenException(
        'Your role doesn’t take deliveries. Choose who’s taking it.',
      );
    }
    if (
      holder.userId &&
      holder.userId !== actor.id &&
      holder.userId !== d.assignedUserId
    ) {
      const allowed = await this.ridersFor(actor, deliveryId);
      if (!allowed.some((r) => r.id === holder.userId)) {
        throw new BadRequestException(
          'They can’t deliver from this location. Give them the Logistics Officer role and the location first.',
        );
      }
    }

    const proof = await this.proofFor(d.companyId, d.storeId);
    // No code with a courier: the office can't get one back from GIG.
    const code = proof === 'code' && !courier ? newDeliveryCode() : null;
    const sameHolder =
      holder.userId === d.assignedUserId && holder.name === d.riderName;
    const now = new Date();
    const [updated] = await this.db
      .update(orderDeliveries)
      .set({
        status: 'out',
        assignedUserId: holder.userId,
        riderName: holder.name,
        ...(courier ? withCourier(courier) : NO_COURIER),
        claimedAt: sameHolder ? (d.claimedAt ?? now) : now,
        outAt: now,
        codeHash: code ? hashDeliveryCode(d.id, code) : null,
        codeAttempts: 0,
        codeSentAt: null,
        failedReason: null,
        updatedAt: now,
      })
      .where(and(this.isAt(d.id, ['ready']), this.heldAsRead(d)))
      .returning()
      .execute();
    if (!updated) {
      throw new BadRequestException(
        'This delivery has changed. Refresh and try again.',
      );
    }

    const riderUser =
      holder.userId && holder.userId !== actor.id
        ? await this.userName(holder.userId)
        : null;
    const rider = holder.userId
      ? holder.userId === actor.id
        ? { firstName: actor.firstName, full: nameOf(actor) }
        : { firstName: riderUser?.firstName, full: nameOf(riderUser ?? {}) }
      : courier
        ? { firstName: courier.label, full: courier.label }
        : { firstName: holder.name?.split(/\s+/)[0], full: holder.name };

    await this.step(updated, 'out', forOther ? 'office' : 'rider', {
      // First name only: the shopper sees it.
      text: courier ? courier.label : (rider.firstName ?? null),
      meta: courier
        ? { courier: courier.courier, courierRef: courier.courierRef }
        : null,
    });

    let sent: 'sent' | 'no_email' | 'failed' | null = null;
    if (code) {
      sent = await this.sendOutEmail(updated, code, rider);
    } else {
      void this.sendOutEmail(updated, null, rider).catch(() => undefined);
    }

    const withWho = forOther
      ? ` with ${rider.full ?? 'a rider'}${courier?.courierRef ? ` (their number ${courier.courierRef})` : ''}`
      : '';
    await this.event(actor.companyId, d.orderId, 'delivery_out', actor.id, {
      message: !code
        ? `Out for delivery${withWho}`
        : sent === 'sent'
          ? `Out for delivery${withWho}. Code sent to the customer`
          : sent === 'no_email'
            ? `Out for delivery${withWho}. No code sent: the customer has no email`
            : `Out for delivery${withWho}. The code email didn’t send`,
      deliveryId: d.id,
    });
    if (
      updated.assignedUserId &&
      updated.assignedUserId !== actor.id &&
      updated.assignedUserId !== d.assignedUserId
    ) {
      void this.alertAssigned(updated, actor);
    }
    return {
      ...(await this.get(actor, deliveryId)),
      codeSent: sent === 'sent',
      codeProblem: code && sent !== 'sent' ? sent : null,
    };
  }

  /** A new code to the customer (the old one stops working). */
  async resendCode(actor: DeliveryActor, deliveryId: string) {
    const d = await this.loadVisible(actor, deliveryId);
    const manager = can(actor, 'deliveries.manage');
    if (d.assignedUserId !== actor.id && !manager) {
      throw new ForbiddenException('This delivery isn’t yours.');
    }
    if (d.status !== 'out') {
      throw new BadRequestException(
        'There’s a code only while it’s out for delivery.',
      );
    }
    if (!d.codeHash) {
      throw new BadRequestException(
        'This delivery has no code: your store confirms deliveries without one.',
      );
    }
    if (
      !manager &&
      d.codeSentAt &&
      Date.now() - new Date(d.codeSentAt).getTime() < RESEND_GAP_MS
    ) {
      throw new BadRequestException(
        'The code was just sent. Give it a minute.',
      );
    }

    const code = newDeliveryCode();
    const [updated] = await this.db
      .update(orderDeliveries)
      .set({
        codeHash: hashDeliveryCode(d.id, code),
        // A manager's resend also unlocks code entry; a rider's doesn't,
        // so resending can't be used to keep guessing.
        ...(manager ? { codeAttempts: 0 } : {}),
        updatedAt: new Date(),
      })
      .where(this.isAt(d.id, ['out']))
      .returning()
      .execute();
    if (!updated) {
      throw new BadRequestException(
        'This delivery has changed. Refresh and try again.',
      );
    }

    const rider = d.assignedUserId
      ? await this.userName(d.assignedUserId)
      : d.riderName
        ? { firstName: d.riderName.split(/\s+/)[0] }
        : null;
    const sent = await this.sendOutEmail(updated, code, rider ?? actor);
    if (sent === 'no_email') {
      throw new BadRequestException(
        'The customer has no email address, so there’s no code to send. Use the photo and their name instead.',
      );
    }
    if (sent === 'failed') {
      throw new BadRequestException(
        'The code didn’t send. Try again in a minute, or use the photo and their name.',
      );
    }
    await this.event(
      actor.companyId,
      d.orderId,
      'delivery_code_resent',
      actor.id,
      {
        message: 'Delivery code sent to the customer again',
        deliveryId: d.id,
      },
    );
    return {
      ...(await this.get(actor, deliveryId)),
      codeSent: true,
      codeProblem: null,
    };
  }

  /** Delivered, with the customer's code. */
  async deliverWithCode(
    actor: DeliveryActor,
    deliveryId: string,
    code: string,
  ) {
    const d = await this.loadVisible(actor, deliveryId);
    this.assertHoldingOut(actor, d);
    if (!d.codeHash) {
      throw new BadRequestException(
        'There’s no code for this delivery. Mark it delivered instead.',
      );
    }
    if (d.codeAttempts >= MAX_CODE_ATTEMPTS) {
      throw new BadRequestException(
        'Too many wrong codes. Use “Customer doesn’t have the code” instead.',
      );
    }

    if (!deliveryCodeMatches(d.id, code, d.codeHash)) {
      const [bumped] = await this.db
        .update(orderDeliveries)
        .set({
          codeAttempts: sql`${orderDeliveries.codeAttempts} + 1`,
          updatedAt: new Date(),
        })
        .where(this.isAt(d.id, ['out']))
        .returning({ attempts: orderDeliveries.codeAttempts })
        .execute();
      const left = Math.max(
        0,
        MAX_CODE_ATTEMPTS - (bumped?.attempts ?? MAX_CODE_ATTEMPTS),
      );
      await this.event(
        actor.companyId,
        d.orderId,
        'delivery_code_wrong',
        actor.id,
        {
          message: `Wrong delivery code entered (${left} ${left === 1 ? 'try' : 'tries'} left)`,
          deliveryId: d.id,
        },
      );
      throw new BadRequestException(
        left > 0
          ? `That code isn’t right. ${left} ${left === 1 ? 'try' : 'tries'} left.`
          : 'That code isn’t right, and that was the last try. Use “Customer doesn’t have the code” instead.',
      );
    }

    return this.markDelivered(actor, d, { verifiedBy: 'code' });
  }

  /**
   * Delivered without the code: a photo and who took it in. Flagged for a
   * manager to look at.
   */
  async deliverWithoutCode(
    actor: DeliveryActor,
    deliveryId: string,
    input: { receiverName: string; photoKey: string },
  ) {
    const d = await this.loadVisible(actor, deliveryId);
    this.assertHoldingOut(actor, d);
    if (!d.codeHash) {
      throw new BadRequestException(
        'There’s no code for this delivery. Mark it delivered instead.',
      );
    }
    const receiverName = (input.receiverName ?? '').trim();
    if (!receiverName) {
      throw new BadRequestException('Add the name of the person who took it.');
    }
    await this.assertProofPhoto(actor.companyId, d.id, input.photoKey);
    return this.markDelivered(actor, d, {
      verifiedBy: 'fallback',
      receiverName: receiverName.slice(0, 120),
      photoKey: input.photoKey,
    });
  }

  /**
   * Delivered, when the delivery has no code (the store confirms by tap
   * or photo): one tap, with a photo if the store asks for one or the
   * rider adds one, and who took it if they say. Not flagged: this is
   * what the store chose. A store that has since switched to codes still
   * wants proof, so it needs the photo.
   *
   * Also straight from packed, without going out (handed over at the
   * shop, or "I'm taking it" never tapped): see deliverFromPacked.
   */
  async deliver(
    actor: DeliveryActor,
    deliveryId: string,
    input: { photoKey?: string | null; receiverName?: string | null },
  ) {
    const d = await this.loadVisible(actor, deliveryId);
    if (d.status === 'ready') return this.deliverFromPacked(actor, d, input);
    this.assertHoldingOut(actor, d);
    if (d.codeHash) {
      throw new BadRequestException(
        'This delivery has a code. Ask the customer for it, or use “Customer doesn’t have the code”.',
      );
    }
    const proof = await this.proofFor(d.companyId, d.storeId);
    const photoKey = input.photoKey?.trim() || null;
    const receiverName = input.receiverName?.trim().slice(0, 120) || null;
    // A courier's delivery is confirmed by the office, who has no photo.
    if (!photoKey && proof !== 'tap' && d.carriedBy !== 'courier') {
      throw new BadRequestException('Add a photo of the delivery.');
    }
    if (photoKey) await this.assertProofPhoto(actor.companyId, d.id, photoKey);
    return this.markDelivered(
      actor,
      d,
      photoKey
        ? { verifiedBy: 'photo', receiverName, photoKey }
        : { verifiedBy: 'tap', receiverName },
    );
  }

  /**
   * Packed and already with the customer, without going out. The same
   * people who could send it out may; nobody holding it, a rider doing so
   * takes it. No "on its way" email, only Delivered. At a store using
   * codes none was sent, so a photo and who took it stand in and a
   * manager checks it.
   */
  private async deliverFromPacked(
    actor: DeliveryActor,
    d: typeof orderDeliveries.$inferSelect,
    input: { photoKey?: string | null; receiverName?: string | null },
  ) {
    this.assertMayDeliverFromPacked(actor, d);
    const proof = proofFromPacked(
      await this.proofFor(d.companyId, d.storeId),
      d.carriedBy === 'courier',
    );
    const photoKey = input.photoKey?.trim() || null;
    const receiverName = input.receiverName?.trim().slice(0, 120) || null;
    if (proof === 'photo_and_name' && (!photoKey || !receiverName)) {
      throw new BadRequestException(
        'No code went to the customer, so take a photo and add who took it.',
      );
    }
    if (proof === 'photo' && !photoKey) {
      throw new BadRequestException('Add a photo of the delivery.');
    }
    if (photoKey) await this.assertProofPhoto(actor.companyId, d.id, photoKey);
    return this.markDelivered(
      actor,
      d,
      proof === 'photo_and_name'
        ? {
            verifiedBy: 'fallback',
            receiverName: receiverName!,
            photoKey: photoKey!,
          }
        : photoKey
          ? { verifiedBy: 'photo', receiverName, photoKey }
          : { verifiedBy: 'tap', receiverName },
      'ready',
    );
  }

  private assertMayDeliverFromPacked(
    actor: DeliveryActor,
    d: typeof orderDeliveries.$inferSelect,
  ) {
    const held = !!d.assignedUserId || !!d.riderName;
    const allowed = mayDeliverFromPacked({
      mine: d.assignedUserId === actor.id,
      manager: can(actor, 'deliveries.manage'),
      takes: can(actor, 'deliveries.take'),
      held,
    });
    if (!allowed) {
      throw new ForbiddenException(
        held ? 'Someone else has this delivery.' : 'This delivery isn’t yours.',
      );
    }
  }

  /** Where the proof photo goes: a presigned PUT, private. */
  async proofUploadUrl(
    actor: DeliveryActor,
    deliveryId: string,
    file: { fileName?: string; contentType?: string },
  ) {
    const d = await this.loadVisible(actor, deliveryId);
    if (d.status === 'ready') this.assertMayDeliverFromPacked(actor, d);
    else this.assertHoldingOut(actor, d);
    const contentType = file.contentType ?? '';
    if (!/^image\/(jpeg|png|webp|heic|heif)$/i.test(contentType)) {
      throw new BadRequestException(
        'The photo must be a JPEG, PNG, WebP or HEIC image.',
      );
    }
    const safeName = (file.fileName ?? 'photo')
      .replace(/[^a-zA-Z0-9._-]/g, '-')
      .slice(-60);
    return this.aws.createPresignedPutUrl({
      key: `${this.proofPrefix(actor.companyId, d.id)}${Date.now()}-${safeName}`,
      contentType,
      publicRead: false,
    });
  }

  /** Couldn't deliver: back in the queue for anyone to take. */
  async fail(
    actor: DeliveryActor,
    deliveryId: string,
    input: { reason: string; note?: string | null },
  ) {
    const d = await this.loadVisible(actor, deliveryId);
    this.assertHoldingOut(actor, d);
    if (!isFailedReason(input.reason)) {
      throw new BadRequestException('Choose why it couldn’t be delivered.');
    }
    const note = input.note?.trim() || null;
    if (input.reason === 'other' && !note) {
      throw new BadRequestException('Say what happened.');
    }

    const now = new Date();
    const [updated] = await this.db
      .update(orderDeliveries)
      .set({
        status: 'ready',
        assignedUserId: null,
        riderName: null,
        ...NO_COURIER,
        claimedAt: null,
        outAt: null,
        codeHash: null,
        codeAttempts: 0,
        codeSentAt: null,
        failedReason: input.reason as DeliveryFailedReason,
        failedAt: now,
        failedCount: sql`${orderDeliveries.failedCount} + 1`,
        note: note ? note.slice(0, 500) : null,
        updatedAt: now,
      })
      .where(this.isAt(d.id, ['out']))
      .returning()
      .execute();
    if (!updated) {
      throw new BadRequestException(
        'This delivery has changed. Refresh and try again.',
      );
    }

    await this.step(
      updated,
      'failed',
      d.assignedUserId === actor.id ? 'rider' : 'office',
      { at: now, meta: { reason: input.reason } },
    );

    const label = FAILED_REASONS[input.reason as DeliveryFailedReason];
    await this.event(actor.companyId, d.orderId, 'delivery_failed', actor.id, {
      message: `Couldn’t deliver: ${label}${note ? `. ${note}` : ''}`,
      deliveryId: d.id,
      reason: input.reason,
      // Who rode it, which the delivery forgets as it goes back in the
      // queue: for the Deliveries by Rider report. The office may be
      // recording it for a rider, so the actor isn't always them.
      riderId: d.assignedUserId,
      riderName: d.riderName,
    });

    void (async () => {
      const overseers = await this.overseersAt(
        actor.companyId,
        d.locationId,
        actor.id,
      );
      this.notify(
        actor.companyId,
        overseers,
        d.storeId,
        'delivery_failed',
        `Couldn’t deliver ${await this.orderNumber(d.orderId)}`,
        `${nameOf(actor) ?? 'The rider'}: ${label}${note ? `. ${note}` : ''}. It’s back in the queue.`,
        d,
      );
    })().catch(() => undefined);

    return this.get(actor, deliveryId);
  }

  // ───────────────────────────────────────────────────────────────────
  // A manager's steps
  // ───────────────────────────────────────────────────────────────────

  /**
   * Give it to a rider, to someone without an account (riderName: the
   * office runs it for them), or take it off whoever has it (both null).
   */
  async assign(
    actor: DeliveryActor,
    deliveryId: string,
    riderId: string | null,
    riderName?: string | null,
    courier?: CourierChoice | null,
  ) {
    this.assertManager(actor);
    const d = await this.loadVisible(actor, deliveryId);
    if (!isOpen(d.status)) {
      throw new BadRequestException('This delivery is finished.');
    }
    const named = courier
      ? courier.label
      : riderName?.trim().slice(0, 80) || null;
    const toUser = named ? null : riderId;
    const sameCourier = courier
      ? d.carriedBy === 'courier' &&
        d.courier === courier.courier &&
        (d.courierRef ?? null) === courier.courierRef
      : d.carriedBy !== 'courier';
    if (toUser === d.assignedUserId && named === d.riderName && sameCourier) {
      return this.get(actor, deliveryId);
    }
    if (courier && d.status === 'out' && d.codeHash) {
      throw new BadRequestException(
        'It went out with a code. Finish it with the rider, or mark it not delivered first.',
      );
    }
    if (d.status === 'out' && !toUser && !named) {
      throw new BadRequestException(
        'It’s out with a rider. Give it to someone else, or wait for them to finish.',
      );
    }
    if (toUser) {
      const allowed = await this.ridersFor(actor, deliveryId);
      if (!allowed.some((r) => r.id === toUser)) {
        throw new BadRequestException(
          'They can’t deliver from this location. Give them the Logistics Officer role and the location first.',
        );
      }
    }

    const [updated] = await this.db
      .update(orderDeliveries)
      .set({
        assignedUserId: toUser,
        riderName: named,
        ...(courier ? withCourier(courier) : NO_COURIER),
        claimedAt: toUser || named ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(and(this.isAt(d.id, [d.status]), this.heldAsRead(d)))
      .returning()
      .execute();
    if (!updated) {
      throw new BadRequestException(
        'This delivery has changed. Refresh and try again.',
      );
    }

    const userName = toUser ? await this.userName(toUser) : null;
    const givenTo = toUser ? (nameOf(userName ?? {}) ?? 'a rider') : named;
    await this.event(
      actor.companyId,
      d.orderId,
      'delivery_assigned',
      actor.id,
      {
        message: givenTo
          ? `Delivery given to ${givenTo}`
          : 'Delivery taken off the rider and put back in the queue',
        deliveryId: d.id,
        riderId: toUser,
        riderName: named,
      },
    );

    if (toUser && toUser !== actor.id) void this.alertAssigned(updated, actor);
    if (d.assignedUserId && d.assignedUserId !== actor.id) {
      this.notify(
        actor.companyId,
        [d.assignedUserId],
        d.storeId,
        'delivery_assigned',
        `Delivery ${await this.orderNumber(d.orderId)} moved`,
        `${nameOf(actor) ?? 'A manager'} gave it to ${givenTo ?? 'the queue'}.`,
        d,
      );
    }
    if (!toUser && !named) void this.alertNew(d.id, actor.id);
    return this.get(actor, deliveryId);
  }

  /** Call it off. The order stays as it is. */
  async cancel(actor: DeliveryActor, deliveryId: string, note?: string | null) {
    this.assertManager(actor);
    const d = await this.loadVisible(actor, deliveryId);
    const [updated] = await this.db
      .update(orderDeliveries)
      .set({
        status: 'cancelled',
        codeHash: null,
        note: note?.trim() ? note.trim().slice(0, 500) : d.note,
        updatedAt: new Date(),
      })
      .where(this.isAt(d.id, OPEN_STATUSES))
      .returning()
      .execute();
    if (!updated) {
      throw new BadRequestException('This delivery is already finished.');
    }
    await this.event(
      actor.companyId,
      d.orderId,
      'delivery_cancelled',
      actor.id,
      {
        message: `Delivery cancelled${note?.trim() ? `: ${note.trim()}` : ''}`,
        deliveryId: d.id,
      },
    );
    if (d.assignedUserId && d.assignedUserId !== actor.id) {
      this.notify(
        actor.companyId,
        [d.assignedUserId],
        d.storeId,
        'delivery_cancelled',
        `Delivery ${await this.orderNumber(d.orderId)} cancelled`,
        d.status === 'out'
          ? `${nameOf(actor) ?? 'A manager'} cancelled it while you had it. Bring it back.`
          : `${nameOf(actor) ?? 'A manager'} cancelled it.`,
        d,
      );
    }
    return this.get(actor, deliveryId);
  }

  /** A manager has looked at a delivery made without the code. */
  async review(actor: DeliveryActor, deliveryId: string) {
    this.assertManager(actor);
    const d = await this.loadVisible(actor, deliveryId);
    if (!d.flaggedAt) return this.get(actor, deliveryId);
    await this.db
      .update(orderDeliveries)
      .set({ reviewedAt: new Date(), updatedAt: new Date() })
      .where(
        and(eq(orderDeliveries.id, d.id), isNull(orderDeliveries.reviewedAt)),
      )
      .execute();
    await this.event(
      actor.companyId,
      d.orderId,
      'delivery_reviewed',
      actor.id,
      {
        message: 'Delivery without code checked',
        deliveryId: d.id,
      },
    );
    return this.get(actor, deliveryId);
  }

  /**
   * The shopper's "I've got it" (docs/deliveries/tracking.md): delivered,
   * confirmed by the customer. Only while it's out, and not for a
   * delivery that went out with a code, where the code is the proof. No
   * delivered email: they've just told us.
   */
  async confirmByCustomer(d: typeof orderDeliveries.$inferSelect) {
    if (d.status !== 'out') {
      throw new BadRequestException(
        d.status === 'delivered'
          ? 'This order has already been delivered.'
          : 'This order isn’t out for delivery yet.',
      );
    }
    if (d.codeHash) {
      throw new BadRequestException(
        'Give the rider your delivery code when your order arrives.',
      );
    }
    const now = new Date();
    const by = d.riderName
      ? d.riderName
      : d.assignedUserId
        ? nameOf((await this.userName(d.assignedUserId)) ?? {})
        : null;
    const result = await this.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(orderDeliveries)
        .set({
          status: 'delivered',
          deliveredAt: now,
          deliveredByUserId: null,
          verifiedBy: 'customer',
          failedReason: null,
          updatedAt: now,
        })
        .where(this.isAt(d.id, ['out']))
        .returning()
        .execute();
      if (!updated) return null;
      await tx.insert(orderEvents).values({
        companyId: d.companyId,
        orderId: d.orderId,
        type: 'delivery_delivered',
        actorUserId: null,
        message: `Delivered${by ? ` by ${by}` : ''}. Confirmed by the customer`,
        meta: { deliveryId: d.id, verifiedBy: 'customer' },
      });
      return updated;
    });
    if (!result) {
      throw new BadRequestException(
        'This delivery has changed. Refresh the page.',
      );
    }
    await this.cache.bumpCompanyVersion(d.companyId);
    await this.step(result, 'delivered', 'customer', { at: now });
    return result;
  }

  /**
   * Couriers to offer when sending a delivery out: the list, then names
   * typed under Other before, most recent first, so the office doesn't
   * type them again.
   */
  async couriersFor(companyId: string) {
    const typed = await this.db.execute<{ name: string }>(sql`
      SELECT text AS name FROM delivery_events
      WHERE company_id = ${companyId}
        AND step = 'out'
        AND meta->>'courier' = 'other'
        AND coalesce(text, '') <> ''
      GROUP BY text
      ORDER BY max(at) DESC
      LIMIT 10
    `);
    return { typed: typed.rows.map((r) => r.name) };
  }

  /** The order's tracking number, shown 7KQ4-M9XP; made if it has none. */
  async trackingCodeFor(companyId: string, orderId: string) {
    const code = await ensureTrackingCode(this.db, companyId, orderId).catch(
      (err) => {
        this.logger.warn(`Tracking number not made: ${err?.message ?? err}`);
        return null;
      },
    );
    return code ? formatTrackingCode(code) : null;
  }

  // ───────────────────────────────────────────────────────────────────
  // Inside
  // ───────────────────────────────────────────────────────────────────

  /**
   * A step on the shopper's timeline (delivery_events). Never fails the
   * step itself: the delivery row still has the time, and the timeline
   * falls back to it (deliveryTimeline).
   */
  private async step(
    d: { id: string; companyId: string },
    step: DeliveryStep,
    source: DeliveryStepSource,
    extra: {
      at?: Date;
      text?: string | null;
      meta?: Record<string, unknown> | null;
    } = {},
  ) {
    await this.db
      .insert(deliveryEvents)
      .values({
        companyId: d.companyId,
        deliveryId: d.id,
        step,
        source,
        at: extra.at ?? new Date(),
        text: extra.text ?? null,
        meta: extra.meta ?? null,
      })
      .execute()
      .catch((err) =>
        this.logger.warn(
          `Delivery step ${step} not written: ${err?.message ?? err}`,
        ),
      );
  }

  private async markDelivered(
    actor: DeliveryActor,
    d: typeof orderDeliveries.$inferSelect,
    how:
      | { verifiedBy: 'code' }
      | { verifiedBy: 'fallback'; receiverName: string; photoKey: string }
      | { verifiedBy: 'photo'; receiverName: string | null; photoKey: string }
      | { verifiedBy: 'tap'; receiverName: string | null },
    /** Out, or packed and handed over without going out. */
    from: 'out' | 'ready' = 'out',
  ) {
    const now = new Date();
    // Nobody had it: a rider marking it delivered took it, as going out
    // would have, so it counts as theirs.
    const claim =
      from === 'ready' &&
      !d.assignedUserId &&
      !d.riderName &&
      can(actor, 'deliveries.take');
    const receiverName = 'receiverName' in how ? how.receiverName : null;
    // The office confirming for a rider: the history says who rode it.
    const byRider = d.assignedUserId
      ? d.assignedUserId === actor.id
        ? null
        : nameOf((await this.userName(d.assignedUserId)) ?? {})
      : d.riderName;
    const by = byRider ? ` by ${byRider}` : '';
    const said =
      how.verifiedBy === 'code'
        ? `Delivered${by}. Customer’s code checked`
        : how.verifiedBy === 'fallback'
          ? `Delivered${by} without the code. Received by ${how.receiverName}, photo taken`
          : how.verifiedBy === 'photo'
            ? `Delivered${by}. Photo taken${receiverName ? `, received by ${receiverName}` : ''}`
            : `Delivered${by}${receiverName ? `. Received by ${receiverName}` : ''}`;
    const message =
      from === 'ready' ? `${said}. Handed over without going out` : said;
    const result = await this.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(orderDeliveries)
        .set({
          status: 'delivered',
          deliveredAt: now,
          deliveredByUserId: actor.id,
          verifiedBy: how.verifiedBy,
          codeHash: null,
          receiverName,
          proofPhotoKey: 'photoKey' in how ? how.photoKey : null,
          // Only a delivery without the code the store asked for.
          flaggedAt: how.verifiedBy === 'fallback' ? now : null,
          failedReason: null,
          ...(claim ? { assignedUserId: actor.id, claimedAt: now } : {}),
          updatedAt: now,
        })
        .where(and(this.isAt(d.id, [from]), this.heldAsRead(d)))
        .returning()
        .execute();
      if (!updated) return null;

      await tx.insert(orderEvents).values({
        companyId: actor.companyId,
        orderId: d.orderId,
        type: 'delivery_delivered',
        actorUserId: actor.id,
        message,
        meta: { deliveryId: d.id, verifiedBy: how.verifiedBy },
      });

      // The order stays Fulfilled. "Delivered" is the delivery's status,
      // shown on the order, so sales, customer totals, returns and refunds,
      // which all count Fulfilled orders, keep counting it.
      return updated;
    });
    if (!result) {
      throw new BadRequestException(
        'This delivery has changed. Refresh and try again.',
      );
    }

    await this.cache.bumpCompanyVersion(actor.companyId);
    await this.step(
      result,
      'delivered',
      result.assignedUserId === actor.id ? 'rider' : 'office',
      { at: now },
    );

    void this.sendDeliveredEmail(result).catch((err) =>
      this.logger.warn(`Delivered email failed: ${err?.message ?? err}`),
    );
    if (how.verifiedBy === 'fallback') {
      void (async () => {
        const overseers = await this.overseersAt(
          actor.companyId,
          d.locationId,
          actor.id,
        );
        this.notify(
          actor.companyId,
          overseers,
          d.storeId,
          'delivery_flagged',
          `${await this.orderNumber(d.orderId)} delivered without the code`,
          `${nameOf(actor) ?? 'The rider'} left it with ${how.receiverName} and took a photo. Check it on the delivery.`,
          d,
        );
      })().catch(() => undefined);
    }

    return this.get(actor, d.id);
  }

  /** The rider who has it, or a manager finishing it for them. */
  private assertHoldingOut(
    actor: DeliveryActor,
    d: typeof orderDeliveries.$inferSelect,
  ) {
    if (d.assignedUserId !== actor.id && !can(actor, 'deliveries.manage')) {
      throw new ForbiddenException('This delivery isn’t yours.');
    }
    if (d.status !== 'out') {
      throw new BadRequestException('It isn’t out for delivery.');
    }
  }

  /** Still held as it was read: nobody took it over in between. */
  private heldAsRead(d: typeof orderDeliveries.$inferSelect) {
    return and(
      d.assignedUserId
        ? eq(orderDeliveries.assignedUserId, d.assignedUserId)
        : isNull(orderDeliveries.assignedUserId),
      d.riderName
        ? eq(orderDeliveries.riderName, d.riderName)
        : isNull(orderDeliveries.riderName),
    );
  }

  /** How the delivery's store confirms deliveries. */
  private async proofFor(
    companyId: string,
    storeId: string,
  ): Promise<DeliveryProof> {
    const [row] = await this.db
      .select({ mode: stores.deliveryProof })
      .from(stores)
      .where(and(eq(stores.companyId, companyId), eq(stores.id, storeId)))
      .limit(1)
      .execute();
    return (row?.mode ?? 'tap') as DeliveryProof;
  }

  /** A proof photo uploaded for this delivery, and really there. */
  private async assertProofPhoto(
    companyId: string,
    deliveryId: string,
    photoKey: string | null | undefined,
  ) {
    if (!photoKey?.startsWith(this.proofPrefix(companyId, deliveryId))) {
      throw new BadRequestException('Add a photo of the delivery.');
    }
    const uploaded = await this.aws
      .assertObjectExists(photoKey)
      .catch(() => false);
    if (!uploaded) {
      throw new BadRequestException(
        'The photo didn’t finish uploading. Take it again.',
      );
    }
  }

  private assertManager(actor: DeliveryActor) {
    if (!can(actor, 'deliveries.manage')) {
      throw new ForbiddenException('Only managers can do that.');
    }
  }

  private proofPrefix(companyId: string, deliveryId: string) {
    return `companies/${companyId}/deliveries/${deliveryId}/`;
  }

  /**
   * Whether the company's plan has Deliveries, as PlanGuard decides for
   * the page: a trial gets it, a lapsed plan doesn't. Orders on plans
   * without it don't open deliveries, so nobody is alerted about a page
   * they can't open.
   */
  private async planAllows(companyId: string) {
    const sub = await this.subscriptions.getWithPlan(companyId);
    if (!sub || !isSubscriptionUsable(sub)) return false;
    if (sub.status === 'trialing') return true;
    return planHasFeature(sub.plan?.name, 'deliveries');
  }

  /**
   * Whether orders at this store open deliveries: the plan has
   * Deliveries, and the Deliveries plugin is on for the company and not
   * switched off at the store. Deliveries already open carry on either
   * way; the plugin can't be turned off while any are open.
   */
  async deliversAt(companyId: string, storeId: string) {
    if (!(await this.planAllows(companyId))) return false;
    return this.settings.isPluginOnForStore(companyId, 'deliveries', storeId);
  }

  /** The row at one of these statuses, for a guarded update. */
  private isAt(id: string, statuses: DeliveryStatus[]) {
    return and(
      eq(orderDeliveries.id, id),
      inArray(orderDeliveries.status, statuses),
    );
  }

  /**
   * Who sees which deliveries: locations.all (owners, managers) see all;
   * others, Logistics Officers included, those leaving their locations,
   * and any with no location yet.
   */
  private scopeFor(actor: DeliveryActor): SQL | undefined {
    if (can(actor, ALL_LOCATIONS_PERMISSION)) return undefined;
    return or(
      isNull(orderDeliveries.locationId),
      sql`${orderDeliveries.locationId} in (
        select ul.location_id from user_locations ul
         where ul.user_id = ${actor.id}
      )`,
    );
  }

  /** scopeFor, plus your own: a delivery stays yours if your locations change. */
  private visibleTo(actor: DeliveryActor): SQL | undefined {
    const scope = this.scopeFor(actor);
    if (!scope) return undefined;
    return or(eq(orderDeliveries.assignedUserId, actor.id), scope);
  }

  private async loadVisible(actor: DeliveryActor, deliveryId: string) {
    const [d] = await this.db
      .select()
      .from(orderDeliveries)
      .where(
        and(
          eq(orderDeliveries.companyId, actor.companyId),
          eq(orderDeliveries.id, deliveryId),
          this.visibleTo(actor),
        ),
      )
      .limit(1)
      .execute();
    if (!d) throw new NotFoundException('Delivery not found');
    return d;
  }

  private async findByOrder(companyId: string, orderId: string) {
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

  /** What's in the parcel: photo, name, quantity. No prices. */
  async itemsOf(companyId: string, orderId: string) {
    const [lines, custom] = await Promise.all([
      this.db
        .select({
          id: orderItems.id,
          name: orderItems.name,
          sku: orderItems.sku,
          quantity: orderItems.quantity,
          metadata: orderItems.metadata,
          itemType: orderItems.itemType,
          imageUrl: sql<
            string | null
          >`coalesce(${productImages.url}, ${defaultImages.url})`,
        })
        .from(orderItems)
        .leftJoin(
          productVariants,
          and(
            eq(productVariants.companyId, companyId),
            eq(productVariants.id, orderItems.variantId),
          ),
        )
        .leftJoin(
          productImages,
          and(
            eq(productImages.companyId, companyId),
            eq(productImages.id, productVariants.imageId),
          ),
        )
        .leftJoin(
          products,
          and(
            eq(products.companyId, companyId),
            eq(products.id, productVariants.productId),
          ),
        )
        .leftJoin(
          defaultImages,
          and(
            eq(defaultImages.companyId, companyId),
            eq(defaultImages.id, products.defaultImageId),
          ),
        )
        .where(
          and(
            eq(orderItems.companyId, companyId),
            eq(orderItems.orderId, orderId),
          ),
        )
        .orderBy(asc(orderItems.createdAt))
        .execute(),
      this.db
        .select({
          id: orderCustomItems.id,
          name: orderCustomItems.name,
          quantity: orderCustomItems.quantity,
        })
        .from(orderCustomItems)
        .where(
          and(
            eq(orderCustomItems.companyId, companyId),
            eq(orderCustomItems.orderId, orderId),
          ),
        )
        .execute(),
    ]);

    return [
      ...lines
        .filter((l) => l.itemType !== 'service')
        .map((l) => ({
          id: l.id,
          name: l.name,
          detail: describeBundlePicks({ metadata: l.metadata }) || null,
          sku: l.sku ?? null,
          quantity: Number(l.quantity ?? 0),
          imageUrl: l.imageUrl ?? null,
        })),
      // Custom lines that are a fee, not goods, aren't in the parcel; the
      // rest (an ad-hoc item) are.
      ...custom
        .filter((c) => !/deliver|shipping|logistic/i.test(c.name ?? ''))
        .map((c) => ({
          id: c.id,
          name: c.name,
          detail: null,
          sku: null,
          quantity: Number(c.quantity ?? 0),
          imageUrl: null,
        })),
    ];
  }

  /** The delivery's steps from the order's audit trail. */
  private async history(
    companyId: string,
    orderId: string,
    deliveryId: string,
  ) {
    const rows = await this.db
      .select({
        id: orderEvents.id,
        type: orderEvents.type,
        message: orderEvents.message,
        createdAt: orderEvents.createdAt,
        actorFirstName: users.firstName,
        actorLastName: users.lastName,
      })
      .from(orderEvents)
      .leftJoin(users, eq(users.id, orderEvents.actorUserId))
      .where(
        and(
          eq(orderEvents.companyId, companyId),
          eq(orderEvents.orderId, orderId),
          // Its own steps; the order's other events stay on the order.
          sql`${orderEvents.meta}->>'deliveryId' = ${deliveryId}`,
        ),
      )
      .orderBy(desc(orderEvents.createdAt))
      .limit(50)
      .execute();
    return rows.map((r) => ({
      id: r.id,
      type: r.type,
      message: r.message,
      createdAt: r.createdAt,
      actorName: nameOf({
        firstName: r.actorFirstName,
        lastName: r.actorLastName,
      }),
    }));
  }

  private async event(
    companyId: string,
    orderId: string,
    type: string,
    actorId: string | null,
    meta: { message: string; deliveryId: string; [k: string]: unknown },
  ) {
    const { message, ...rest } = meta;
    await this.db
      .insert(orderEvents)
      .values({
        companyId,
        orderId,
        type,
        actorUserId: actorId,
        message,
        meta: rest,
      })
      .execute()
      .catch((err) =>
        this.logger.warn(
          `Delivery event ${type} not written: ${err?.message ?? err}`,
        ),
      );
  }

  private async orderNumber(orderId: string) {
    const [o] = await this.db
      .select({ n: orders.orderNumber })
      .from(orders)
      .where(eq(orders.id, orderId))
      .limit(1)
      .execute();
    return o?.n ?? 'an order';
  }

  private async userName(userId: string) {
    const [u] = await this.db
      .select({ firstName: users.firstName, lastName: users.lastName })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)
      .execute();
    return u ?? null;
  }

  /** The customer's email: the checkout's, the customer's, the address's. */
  private async customerContact(companyId: string, orderId: string) {
    const [row] = await this.db
      .select({
        checkoutEmail: checkouts.email,
        customerEmail: customers.billingEmail,
        customerFirstName: customers.firstName,
        address: orders.shippingAddress,
        orderNumber: orders.orderNumber,
        storeId: orders.storeId,
        storeName: stores.name,
      })
      .from(orders)
      .leftJoin(checkouts, eq(checkouts.id, orders.checkoutId))
      .leftJoin(
        customers,
        and(
          eq(customers.companyId, companyId),
          eq(customers.id, orders.customerId),
        ),
      )
      .leftJoin(stores, eq(stores.id, orders.storeId))
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .limit(1)
      .execute();
    if (!row) return null;
    const address = (row.address ?? {}) as Record<string, any>;
    const email =
      row.checkoutEmail || row.customerEmail || address.email || null;
    return {
      email:
        typeof email === 'string' && email.includes('@') ? email.trim() : null,
      firstName: address.firstName || row.customerFirstName || null,
      address,
      orderNumber: row.orderNumber,
      storeId: row.storeId,
      storeName: row.storeName ?? undefined,
    };
  }

  private async orderUrl(companyId: string, storeId: string, orderId: string) {
    const base = await this.storeBase(companyId, storeId);
    return base ? `${base}/order/${orderId}` : null;
  }

  private async storeBase(companyId: string, storeId: string) {
    const store = await this.stores
      .getPrimaryStoreUrl(companyId, storeId)
      .catch(() => ({ url: null as string | null }));
    return store.url ? store.url.replace(/\/+$/, '') : null;
  }

  /**
   * "On its way" to the customer, with the code when the store uses
   * codes (code null: no code, just the news).
   */
  private async sendOutEmail(
    d: typeof orderDeliveries.$inferSelect,
    code: string | null,
    rider: { firstName?: string | null },
  ): Promise<'sent' | 'no_email' | 'failed'> {
    try {
      const c = await this.customerContact(d.companyId, d.orderId);
      if (!c?.email) return 'no_email';
      const [items, base, trackingCode] = await Promise.all([
        this.itemsOf(d.companyId, d.orderId),
        this.storeBase(d.companyId, c.storeId),
        this.trackingCodeFor(d.companyId, d.orderId),
      ]);
      const orderUrl = base ? `${base}/order/${d.orderId}` : null;
      const courier = courierOf(d);
      await this.emails.sendOutForDelivery(
        { companyId: d.companyId, storeId: c.storeId, toEmail: c.email },
        {
          orderNumber: c.orderNumber,
          storeName: c.storeName,
          customerName: c.firstName,
          riderName: rider.firstName ?? null,
          code,
          address: addressLine(c.address),
          items: items.map((i) => ({
            name: i.name,
            variant: i.detail,
            quantity: i.quantity,
            imageUrl: i.imageUrl,
          })),
          orderUrl,
          trackingCode,
          trackUrl:
            base && trackingCode ? `${base}/track/${trackingCode}` : null,
          courier: courier?.name
            ? { name: courier.name, ref: courier.ref }
            : null,
        },
      );
      if (code) {
        await this.db
          .update(orderDeliveries)
          .set({ codeSentAt: new Date() })
          .where(eq(orderDeliveries.id, d.id))
          .execute();
      }
      return 'sent';
    } catch (err: any) {
      this.logger.warn(`Out for delivery email failed: ${err?.message ?? err}`);
      return 'failed';
    }
  }

  private async sendDeliveredEmail(d: typeof orderDeliveries.$inferSelect) {
    const c = await this.customerContact(d.companyId, d.orderId);
    if (!c?.email) return;
    const [items, orderUrl] = await Promise.all([
      this.itemsOf(d.companyId, d.orderId),
      this.orderUrl(d.companyId, c.storeId, d.orderId),
    ]);
    await this.emails.sendDelivered(
      { companyId: d.companyId, storeId: c.storeId, toEmail: c.email },
      {
        orderNumber: c.orderNumber,
        storeName: c.storeName,
        customerName: c.firstName,
        deliveredAt: (d.deliveredAt ?? new Date()).toISOString(),
        receiverName: d.receiverName ?? null,
        items: items.map((i) => ({
          name: i.name,
          variant: i.detail,
          quantity: i.quantity,
          imageUrl: i.imageUrl,
        })),
        orderUrl,
      },
    );
  }

  // ── Who hears about it ─────────────────────────────────────────────

  /**
   * Who oversees a delivery and hears how it's going (Tyler, 2026-12-06):
   * the Logistics Officers who look after its location, and nobody else.
   * Without one there (most Growth and Pro shops, where the owner does it)
   * the company's owners hear instead. Riders hear only about deliveries
   * given to them, and still see the queue on the Deliveries page.
   *
   * The person who did the step is left out but still counts: an officer
   * who packs an order doesn't send the alert to the owner.
   */
  private async overseersAt(
    companyId: string,
    locationId: string | null,
    actorId: string | null,
  ): Promise<string[]> {
    const officers = await this.logisticsAt(companyId, locationId);
    const people = officers.length ? officers : await this.ownersOf(companyId);
    return people.filter((id) => id !== actorId);
  }

  /**
   * Logistics Officers who look after the location (user_locations). No
   * location: all of them.
   */
  private async logisticsAt(
    companyId: string,
    locationId: string | null,
  ): Promise<string[]> {
    const rows = await this.db.execute(sql`
      select distinct u.id
        from users u
        join company_roles r on r.id = u.company_role_id
                            and r.company_id = u.company_id
                            and r.name = ${LOGISTICS_ROLE}
       where u.company_id = ${companyId}
         and u.is_active
         and (
           ${locationId}::uuid is null
           or exists (select 1 from user_locations ul
                       where ul.user_id = u.id and ul.location_id = ${locationId})
         )`);
    const list = ((rows as any).rows ?? rows) as { id: string }[];
    return list.map((r) => r.id);
  }

  /** The company's active owners. */
  private async ownersOf(companyId: string): Promise<string[]> {
    const rows = await this.db.execute(sql`
      select u.id
        from users u
        join company_roles r on r.id = u.company_role_id
                            and r.company_id = u.company_id
                            and r.name = 'owner'
       where u.company_id = ${companyId}
         and u.is_active`);
    const list = ((rows as any).rows ?? rows) as { id: string }[];
    return list.map((r) => r.id);
  }

  private notify(
    companyId: string,
    userIds: string[],
    storeId: string | null,
    type: NotificationType,
    title: string,
    body: string,
    d: { id: string; orderId: string },
  ) {
    for (const userId of new Set(userIds)) {
      void this.notifications
        .create({
          companyId,
          storeId,
          userId,
          type,
          title,
          body,
          data: { deliveryId: d.id, orderId: d.orderId },
          channel: 'both',
        })
        .catch(() => undefined);
    }
  }

  /** Facts for an alert: order number, area, items, packed. */
  private async alertFacts(deliveryId: string) {
    const [row] = await this.db
      .select({
        delivery: orderDeliveries,
        orderNumber: orders.orderNumber,
        address: orders.shippingAddress,
        storeName: stores.name,
        locationName: inventoryLocations.name,
        itemCount: sql<number>`(
          coalesce((select sum(oi.quantity) from order_items oi where oi.order_id = ${orderDeliveries.orderId}), 0)
          + coalesce((select sum(oc.quantity) from order_custom_items oc where oc.order_id = ${orderDeliveries.orderId}), 0)
        )`,
      })
      .from(orderDeliveries)
      .innerJoin(orders, eq(orders.id, orderDeliveries.orderId))
      .leftJoin(stores, eq(stores.id, orderDeliveries.storeId))
      .leftJoin(
        inventoryLocations,
        eq(inventoryLocations.id, orderDeliveries.locationId),
      )
      .where(eq(orderDeliveries.id, deliveryId))
      .limit(1)
      .execute();
    if (!row) return null;
    return {
      d: row.delivery,
      orderNumber: row.orderNumber,
      area: areaOf(row.address),
      storeName: row.storeName ?? 'Your store',
      locationName: row.locationName ?? null,
      itemCount: Number(row.itemCount ?? 0),
    };
  }

  private deliveryUrl(deliveryId: string) {
    return `${process.env.CLIENT_DASHBOARD_URL ?? ''}/deliveries/${deliveryId}`;
  }

  /**
   * An order needs delivery (paid, or sent for dispatch first), or went
   * back to the queue: whoever oversees it (overseersAt), bell and email.
   */
  private async alertNew(deliveryId: string, actorId: string | null) {
    try {
      const f = await this.alertFacts(deliveryId);
      if (!f || f.d.assignedUserId || f.d.riderName || !isOpen(f.d.status))
        return;
      const people = await this.overseersAt(
        f.d.companyId,
        f.d.locationId,
        actorId,
      );
      if (!people.length) return;
      const items = `${f.itemCount} item${f.itemCount === 1 ? '' : 's'}`;
      this.notify(
        f.d.companyId,
        people,
        f.d.storeId,
        'delivery_new',
        `${f.orderNumber} needs delivery`,
        `${items}${f.area ? ` to ${f.area}` : ''}. ${f.d.packedAt ? 'Packed and ready.' : 'Being packed.'}`,
        f.d,
      );
      await this.emailPeople(f.d.companyId, people, {
        kind: 'new',
        storeName: f.storeName,
        orderNumber: f.orderNumber,
        area: f.area,
        itemCount: f.itemCount,
        packed: !!f.d.packedAt,
        locationName: f.locationName,
        deliveryUrl: this.deliveryUrl(f.d.id),
      });
    } catch (err: any) {
      this.logger.warn(`Delivery alert failed: ${err?.message ?? err}`);
    }
  }

  /**
   * Packed: the rider who has it, and whoever oversees it. Bell only.
   */
  private async alertReady(
    d: typeof orderDeliveries.$inferSelect,
    actorId: string | null,
  ) {
    try {
      const f = await this.alertFacts(d.id);
      if (!f) return;
      const overseers = await this.overseersAt(
        d.companyId,
        d.locationId,
        actorId,
      );
      if (d.assignedUserId) {
        if (d.assignedUserId !== actorId) {
          this.notify(
            d.companyId,
            [d.assignedUserId],
            d.storeId,
            'delivery_ready',
            `${f.orderNumber} is packed`,
            'It’s ready for you to take out.',
            d,
          );
        }
        const rider = await this.userName(d.assignedUserId);
        this.notify(
          d.companyId,
          overseers.filter((id) => id !== d.assignedUserId),
          d.storeId,
          'delivery_ready',
          `${f.orderNumber} is packed`,
          `Ready to go${f.area ? ` to ${f.area}` : ''}. ${nameOf(rider ?? {}) ?? 'A rider'} has it.`,
          d,
        );
        return;
      }
      this.notify(
        d.companyId,
        overseers,
        d.storeId,
        'delivery_ready',
        `${f.orderNumber} is packed`,
        `Ready to go${f.area ? ` to ${f.area}` : ''}. ${d.riderName ? `${d.riderName} has it.` : 'Nobody has taken it yet.'}`,
        d,
      );
    } catch (err: any) {
      this.logger.warn(`Delivery ready alert failed: ${err?.message ?? err}`);
    }
  }

  /**
   * Sent for dispatch: whoever oversees it and the rider who has it, bell
   * and email.
   */
  private async alertDispatch(
    d: typeof orderDeliveries.$inferSelect,
    actorId: string | null,
  ) {
    try {
      const f = await this.alertFacts(d.id);
      if (!f) return;
      const overseers = await this.overseersAt(
        d.companyId,
        d.locationId,
        actorId,
      );
      const people = [
        ...new Set([
          ...overseers,
          ...(d.assignedUserId && d.assignedUserId !== actorId
            ? [d.assignedUserId]
            : []),
        ]),
      ];
      if (!people.length) return;
      const rider = d.assignedUserId
        ? nameOf((await this.userName(d.assignedUserId)) ?? {})
        : null;
      const items = `${f.itemCount} item${f.itemCount === 1 ? '' : 's'}`;
      this.notify(
        d.companyId,
        people,
        d.storeId,
        'delivery_dispatch',
        `${f.orderNumber} sent for dispatch`,
        `${items}${f.area ? ` to ${f.area}` : ''} is being packed. ${rider ? `${rider} has it.` : 'Nobody has taken it yet.'}`,
        d,
      );
      await this.emailPeople(d.companyId, people, {
        kind: 'dispatch',
        storeName: f.storeName,
        orderNumber: f.orderNumber,
        area: f.area,
        itemCount: f.itemCount,
        packed: false,
        locationName: f.locationName,
        riderName: rider,
        deliveryUrl: this.deliveryUrl(d.id),
      });
    } catch (err: any) {
      this.logger.warn(
        `Delivery dispatch alert failed: ${err?.message ?? err}`,
      );
    }
  }

  /** A manager gave it to a rider: bell and email to them. */
  private async alertAssigned(
    d: typeof orderDeliveries.$inferSelect,
    by: DeliveryActor,
  ) {
    try {
      const f = await this.alertFacts(d.id);
      if (!f || !d.assignedUserId) return;
      const items = `${f.itemCount} item${f.itemCount === 1 ? '' : 's'}`;
      this.notify(
        d.companyId,
        [d.assignedUserId],
        d.storeId,
        'delivery_assigned',
        `${f.orderNumber} is yours to deliver`,
        `${nameOf(by) ?? 'A manager'} gave it to you: ${items}${f.area ? ` to ${f.area}` : ''}.`,
        d,
      );
      await this.emailPeople(d.companyId, [d.assignedUserId], {
        kind: 'assigned',
        storeName: f.storeName,
        orderNumber: f.orderNumber,
        area: f.area,
        itemCount: f.itemCount,
        packed: !!f.d.packedAt,
        locationName: f.locationName,
        assignedBy: nameOf(by),
        deliveryUrl: this.deliveryUrl(d.id),
      });
    } catch (err: any) {
      this.logger.warn(
        `Delivery assigned alert failed: ${err?.message ?? err}`,
      );
    }
  }

  private async emailPeople(
    companyId: string,
    userIds: string[],
    data: Parameters<DeliveryEmailsService['sendAlert']>[1],
  ) {
    if (!userIds.length) return;
    const off = await this.prefs.emailOffUserIds(userIds, 'deliveries');
    const to = userIds.filter((id) => !off.has(id));
    if (!to.length) return;
    const rows = await this.db
      .select({ email: users.email })
      .from(users)
      .where(and(eq(users.companyId, companyId), inArray(users.id, to)))
      .execute();
    await this.emails.sendAlert(
      rows.map((r) => r.email).filter((e): e is string => !!e),
      data,
    );
  }
}
