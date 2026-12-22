import { DomainEvents } from 'src/infrastructure/events/domain-events';
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  aliasedTable,
  and,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import { normalizeTrackingCode } from '../deliveries/tracking/tracking-code';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { InvoiceService } from 'src/domains/finance/invoice/invoice.service';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { User } from 'src/domains/iam/types/user.type';
import {
  orderItems,
  orderCustomItems,
  orders,
  products,
  productImages,
  productVariants,
  orderEvents,
  users,
  invoices,
  payments,
  paymentFiles,
  customers,
  orderDeliveries,
  customerAddresses,
  orderDispatches,
  companySubscriptions,
  subscriptionPlans,
  inventoryLocations,
  inventoryReservations,
  services,
  media,
  appointments,
  pickupLocations,
  stores,
} from 'src/infrastructure/drizzle/schema';

// Fallback image for default variants that have no image of their own.
const defaultImages = aliasedTable(productImages, 'default_images');
import { ListOrdersInput } from './input/list-orders.type';
import {
  decodeCursor,
  sliceCursorPage,
} from 'src/infrastructure/pagination/cursor';
import {
  InventoryStockService,
  sumQtyByVariant,
} from '../inventory/services/inventory-stock.service';
import { InventoryLedgerService } from '../inventory/services/inventory-ledger.service';
import { ZohoBooksService } from 'src/domains/integration/zoho/zoho-books.service';
import { NotificationsService } from 'src/domains/notification/in-app/notifications.service';
import { PaymentService } from 'src/domains/finance/payment/services/payment.service';
import { LoyaltyService } from 'src/domains/loyalty/loyalty.service';
import { CompanySettingsService } from 'src/domains/company-settings/company-settings.service';
import { RecordOrderPaymentInput } from './input/record-order-payment.type';
import { SetOrderDeliveryInput } from './input/set-order-delivery.type';
import {
  CHANNEL_LABELS,
  channelLockedReason,
  type SalesChannel,
} from './input/sales-channel.type';
import { isEnterprisePlan } from 'src/domains/subscriptions/plan-tier';
import { orderAddressFromSaved } from './order-address';
import {
  assertOrderTotalsEditable,
  isFinishedOrder,
} from './order-status-rules';
import { toStorefrontOrderView } from './storefront-order-view';

/** Thrown to roll back getFulfilmentOptions' dry run of a fulfilment. */
class DryRunRollback extends Error {}

/**
 * An order a shopper placed online: through the store's checkout (card or
 * WhatsApp) or imported as an online order. It belongs to the brand, not
 * to a shop: whichever location it ships from, the warehouse included,
 * every shop of the store sees it and can handle it. Orders staff make by
 * hand, quotes and till sales stay with their own location.
 */
const isOnlineOrder = sql`(${orders.channel} = 'online' or ${orders.cartId} is not null)`;

/**
 * Whose orders a request may see (docs/location-access/plan.md): with a
 * userId, orders going out from one of that person's locations, orders
 * with no location yet, and the online orders of every store they have
 * access to. Null: no limit (locations.all, or an app that doesn't send
 * its version, see isLegacyApp).
 */
export type OrderLocationScope = { userId: string } | null;

function visibleTo(scope: OrderLocationScope | undefined) {
  if (!scope) return undefined;
  return or(
    isNull(orders.originInventoryLocationId),
    sql`${orders.originInventoryLocationId} in (
      select ul.location_id from user_locations ul
       where ul.user_id = ${scope.userId}
    )`,
    and(
      isOnlineOrder,
      sql`${orders.storeId} in (
        select usa.store_id from user_store_access usa
         where usa.user_id = ${scope.userId} and usa.is_active = true
      )`,
    ),
  );
}

/**
 * The location dropdown on the Orders list: orders going out from that
 * location, plus the store's online orders, which every shop handles
 * whichever location they ship from. Orders with no location show under
 * All locations.
 */
function atLocation(locationId: string | undefined) {
  if (!locationId) return undefined;
  return or(eq(orders.originInventoryLocationId, locationId), isOnlineOrder);
}

/** A tracking number typed with or without its dash finds the order. */
const trackingCodeMatch = (search: string) => {
  const code = normalizeTrackingCode(search);
  return code ? eq(orders.trackingCode, code) : undefined;
};

@Injectable()
export class OrdersService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly stock: InventoryStockService,
    private readonly ledger: InventoryLedgerService,
    private readonly zohoBooks: ZohoBooksService,
    private readonly notifications: NotificationsService,
    private readonly paymentService: PaymentService,
    private readonly loyalty: LoyaltyService,
    private readonly audit: AuditLogService,
    private readonly invoiceService: InvoiceService,
    private readonly events: DomainEvents,
    private readonly companySettings: CompanySettingsService,
  ) {}

  // -----------------------
  // GET /orders/:id
  // -----------------------
  async getOrder(
    companyId: string,
    orderId: string,
    scope?: OrderLocationScope,
  ) {
    const order = await this.db
      .select()
      .from(orders)
      .where(
        and(
          eq(orders.companyId, companyId),
          eq(orders.id, orderId),
          visibleTo(scope),
        ),
      )
      .execute();

    if (!order?.[0]) throw new NotFoundException('Order not found');

    let originLocationName: string | null = null;
    if (order[0].originInventoryLocationId) {
      const [loc] = await this.db
        .select({ name: inventoryLocations.name })
        .from(inventoryLocations)
        .where(
          and(
            eq(inventoryLocations.companyId, companyId),
            eq(inventoryLocations.id, order[0].originInventoryLocationId),
          ),
        )
        .execute();
      originLocationName = loc?.name ?? null;
    }

    const rows = await this.db
      .select({
        item: orderItems,
        // Product line items resolve through variant/default images; a
        // service (booking) line item has no variantId at all, so those
        // joins miss and this falls through to the service's own featured
        // image instead — mirrors the same fix in enrichOrderRows.
        imageUrl: sql<
          string | null
        >`COALESCE(${productImages.url}, ${defaultImages.url}, ${media.url})`,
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
      .leftJoin(
        services,
        and(
          eq(services.companyId, companyId),
          eq(services.id, orderItems.serviceId),
        ),
      )
      .leftJoin(
        media,
        and(eq(media.companyId, companyId), eq(media.id, services.imageId)),
      )
      .where(
        and(
          eq(orderItems.companyId, companyId),
          eq(orderItems.orderId, orderId),
        ),
      )
      .execute();

    const items = rows.map((r) => ({
      ...r.item,
      imageUrl: r.imageUrl ?? null,
    }));

    // POS custom items live in their own table — surface them in the same
    // shape so order details show the full sale.
    const customRows = await this.db
      .select()
      .from(orderCustomItems)
      .where(
        and(
          eq(orderCustomItems.companyId, companyId),
          eq(orderCustomItems.orderId, orderId),
        ),
      )
      .execute();

    const customItems = customRows.map((c) => ({
      id: c.id,
      variantId: null,
      name: c.name,
      sku: null,
      quantity: c.quantity,
      unitPrice: c.unitPrice,
      lineTotal: c.lineTotal,
      note: c.note ?? null,
      imageUrl: null,
      isCustom: true,
    }));

    const eventRows = await this.db
      .select({
        event: orderEvents,
        actorFirstName: users.firstName,
        actorLastName: users.lastName,
      })
      .from(orderEvents)
      .leftJoin(
        users,
        and(
          eq(users.companyId, companyId),
          eq(users.id, orderEvents.actorUserId),
        ),
      )
      .where(
        and(
          eq(orderEvents.companyId, companyId),
          eq(orderEvents.orderId, orderId),
        ),
      )
      .orderBy(desc(orderEvents.createdAt))
      .execute();

    // Who did it, for the order's audit trail on every client. Null for
    // what no staff member did: a customer's checkout, an automatic job.
    const events = eventRows.map((r) => ({
      ...r.event,
      actorName:
        [r.actorFirstName, r.actorLastName].filter(Boolean).join(' ') || null,
    }));

    // Whether the order holds stock now. For Payment First this is the
    // order page's Hold stock / Release stock switch.
    const [heldRow] = await this.db
      .select({ id: inventoryReservations.id })
      .from(inventoryReservations)
      .where(
        and(
          eq(inventoryReservations.companyId, companyId),
          eq(inventoryReservations.orderId, orderId),
          eq(inventoryReservations.status, 'reserved' as any),
        ),
      )
      .limit(1)
      .execute();
    const stockHeld = !!heldRow;

    // Stock held for this order away from where it ships from: the team
    // brings it there before sending (an online order gathers what its
    // location lacks, InventoryAvailabilityService.planHoldsAt).
    const origin = order[0].originInventoryLocationId;
    const awayRows = origin
      ? await this.db
          .select({
            locationId: inventoryReservations.locationId,
            locationName: inventoryLocations.name,
            variantId: inventoryReservations.productVariantId,
            product: products.name,
            variant: productVariants.title,
            quantity: inventoryReservations.quantity,
          })
          .from(inventoryReservations)
          .leftJoin(
            inventoryLocations,
            eq(inventoryLocations.id, inventoryReservations.locationId),
          )
          .leftJoin(
            productVariants,
            eq(productVariants.id, inventoryReservations.productVariantId),
          )
          .leftJoin(products, eq(products.id, productVariants.productId))
          .where(
            and(
              eq(inventoryReservations.companyId, companyId),
              eq(inventoryReservations.orderId, orderId),
              eq(inventoryReservations.status, 'reserved' as any),
              ne(inventoryReservations.locationId, origin),
            ),
          )
          .execute()
      : [];
    const gatherByLocation = new Map<
      string,
      {
        locationId: string;
        locationName: string;
        items: { variantId: string; name: string; quantity: number }[];
      }
    >();
    for (const r of awayRows) {
      const g = gatherByLocation.get(r.locationId) ?? {
        locationId: r.locationId,
        locationName: (r.locationName ?? '').trim() || 'Another location',
        items: [],
      };
      g.items.push({
        variantId: r.variantId,
        name:
          [
            r.product,
            r.variant && r.variant !== 'Default Title' ? r.variant : null,
          ]
            .filter(Boolean)
            .join(' – ') || 'Item',
        quantity: Number(r.quantity ?? 0),
      });
      gatherByLocation.set(r.locationId, g);
    }
    const gather = [...gatherByLocation.values()];

    // Who the order is for, so every client can show them even when the
    // order itself has no address (in-store and till sales usually
    // don't). Read here rather than by each client from the customer
    // record.
    const customer = order[0].customerId
      ? await this.orderCustomerSummary(companyId, order[0].customerId)
      : null;

    return {
      ...order[0],
      originLocationName,
      items: [...items, ...customItems],
      events,
      stockHeld,
      /** Stock to bring to the shipping location, by where it's held. */
      gather,
      customer,
    };
  }

  /**
   * The order's customer for the order page: contact details and their
   * default shipping and billing addresses, shaped like the order's own
   * addresses (firstName, address1, city…) so clients render either the
   * same way. Billing falls back to the shipping address.
   */
  private async orderCustomerSummary(companyId: string, customerId: string) {
    const [c] = await this.db
      .select({
        id: customers.id,
        displayName: customers.displayName,
        firstName: customers.firstName,
        lastName: customers.lastName,
        companyName: customers.companyName,
        email: customers.billingEmail,
        phone: customers.phone,
      })
      .from(customers)
      .where(
        and(eq(customers.companyId, companyId), eq(customers.id, customerId)),
      )
      .limit(1)
      .execute();
    if (!c) return null;

    const addresses = await this.db
      .select()
      .from(customerAddresses)
      .where(
        and(
          eq(customerAddresses.companyId, companyId),
          eq(customerAddresses.customerId, customerId),
          or(
            eq(customerAddresses.isDefaultShipping, true),
            eq(customerAddresses.isDefaultBilling, true),
          ),
        ),
      )
      .execute();

    const asOrderAddress = (a: (typeof addresses)[number] | undefined) =>
      a
        ? {
            customerAddressId: a.id,
            firstName: a.firstName ?? null,
            lastName: a.lastName ?? null,
            phone: a.phone ?? null,
            address1: a.line1,
            address2: a.line2 ?? null,
            city: a.city,
            state: a.state ?? null,
            postalCode: a.postalCode ?? null,
            country: a.country,
          }
        : null;

    const shipping = addresses.find((a) => a.isDefaultShipping);
    const billing = addresses.find((a) => a.isDefaultBilling) ?? shipping;

    return {
      ...c,
      defaultShippingAddress: asOrderAddress(shipping),
      defaultBillingAddress: asOrderAddress(billing),
    };
  }

  async getOrderStorefront(
    companyId: string,
    storeId: string,
    orderId: string,
  ) {
    const orderRows = await this.db
      .select()
      .from(orders)
      .where(
        and(
          eq(orders.companyId, companyId),
          eq(orders.storeId, storeId),
          eq(orders.id, orderId),
        ),
      )
      .execute();

    const order = orderRows?.[0];
    if (!order) throw new NotFoundException('Order not found');

    const rows = await this.db
      .select({
        item: orderItems,
        // Product line items resolve through variant/default images; a
        // service (booking) line item has no variantId at all, so those
        // joins miss and this falls through to the service's own featured
        // image instead — mirrors the same fix in enrichOrderRows.
        imageUrl: sql<
          string | null
        >`COALESCE(${productImages.url}, ${defaultImages.url}, ${media.url})`,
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
      .leftJoin(
        services,
        and(
          eq(services.companyId, companyId),
          eq(services.id, orderItems.serviceId),
        ),
      )
      .leftJoin(
        media,
        and(eq(media.companyId, companyId), eq(media.id, services.imageId)),
      )
      .where(
        and(
          eq(orderItems.companyId, companyId),
          eq(orderItems.orderId, orderId),
        ),
      )
      .execute();

    const items = rows.map((r) => ({
      ...r.item,
      imageUrl: r.imageUrl ?? null,
    }));

    // POS custom items live in their own table — surface them in the same
    // shape so order details show the full sale.
    const customRows = await this.db
      .select()
      .from(orderCustomItems)
      .where(
        and(
          eq(orderCustomItems.companyId, companyId),
          eq(orderCustomItems.orderId, orderId),
        ),
      )
      .execute();

    const customItems = customRows.map((c) => ({
      id: c.id,
      name: c.name,
      quantity: c.quantity,
      unitPrice: c.unitPrice,
      lineTotal: c.lineTotal,
      imageUrl: null,
    }));

    const [pickupLocation] = order.pickupLocationId
      ? await this.db
          .select({
            name: pickupLocations.name,
            address: pickupLocations.address,
            state: pickupLocations.state,
            instructions: pickupLocations.instructions,
          })
          .from(pickupLocations)
          .where(
            and(
              eq(pickupLocations.companyId, companyId),
              eq(pickupLocations.id, order.pickupLocationId),
            ),
          )
          .limit(1)
          .execute()
      : [];

    // Only for the greeting and the "confirmation sent to" line, when the
    // checkout didn't capture a name or email of its own (pickup orders).
    const [customer] = order.customerId
      ? await this.db
          .select({
            firstName: customers.firstName,
            billingEmail: customers.billingEmail,
          })
          .from(customers)
          .where(
            and(
              eq(customers.companyId, companyId),
              eq(customers.id, order.customerId),
            ),
          )
          .limit(1)
          .execute()
      : [];

    // ✅ Payment (storefront-safe)
    const payRows = await this.db
      .select({
        id: payments.id,
        method: payments.method,
        status: payments.status,
        provider: payments.provider,
        amountMinor: payments.amountMinor,
        currency: payments.currency,
        createdAt: payments.createdAt,
      })
      .from(payments)
      .where(
        and(eq(payments.companyId, companyId), eq(payments.orderId, orderId)),
      )
      .orderBy(desc(payments.createdAt))
      .limit(1)
      .execute();

    const payment = payRows?.[0] ?? null;

    // Real remaining balance — sums ALL succeeded payments for the order,
    // not just the most recent row. `payment` above (most-recent-only) is
    // fine for the common single-payment case but is wrong for an order
    // that already has a succeeded deposit and needs a second payment for
    // the balance — this mirrors the SUM(...) already used internally by
    // recordOrderPayment/finalizeGatewayPaymentForOrder, exposed here so
    // the storefront can recover "what's still owed" from just the
    // orderId, without carrying that state in a URL that can be lost.
    const [{ alreadyPaid }] = await this.db
      .select({
        alreadyPaid: sql<number>`COALESCE(SUM(${payments.amountMinor}), 0)`,
      })
      .from(payments)
      .where(
        and(
          eq(payments.companyId, companyId),
          eq(payments.orderId, orderId),
          eq(payments.status, 'succeeded'),
        ),
      )
      .execute();

    const alreadyPaidMinor = Number(alreadyPaid ?? 0);
    const orderTotalMinor =
      Number((order as any).totalMinor) ||
      Math.round(Number((order as any).total ?? 0) * 100);
    const remainingMinor = Math.max(orderTotalMinor - alreadyPaidMinor, 0);

    // What's actually due RIGHT NOW — distinct from remainingMinor (the
    // order's total outstanding balance). For a deposit booking, the
    // pending payments row was seeded with just the deposit amount, not
    // the full order total (see booking-checkout.service.ts) — this is
    // what the storefront payment page should charge on this attempt.
    // Falls back to remainingMinor when there's no pending row (e.g. the
    // balance hasn't been initiated as a new payment attempt yet).
    const amountDueNowMinor =
      payment?.status === 'pending'
        ? Math.min(Number(payment.amountMinor), remainingMinor)
        : remainingMinor;

    let evidenceCount = 0;

    if (payment?.id) {
      const [row] = await this.db
        .select({ count: sql<number>`count(*)` })
        .from(paymentFiles)
        .where(
          and(
            eq(paymentFiles.companyId, companyId),
            eq(paymentFiles.paymentId, payment.id),
          ),
        )
        .execute();

      evidenceCount = Number(row?.count ?? 0);
    }

    return toStorefrontOrderView({
      order,
      items: [...items, ...customItems],
      pickupLocation: pickupLocation ?? null,
      customer: customer ?? null,
      payment,
      evidenceCount,
      alreadyPaidMinor,
      remainingMinor,
      amountDueNowMinor,
    });
  }

  // -----------------------
  // GET /orders
  // -----------------------
  /**
   * One grouped-count query for every status tab, instead of the admin UI
   * firing a separate full listOrders() call (with its row fetch + item
   * enrichment) per tab just to read `count`.
   */
  async getStatusCounts(
    companyId: string,
    storeId: string,
    scope?: OrderLocationScope,
    locationId?: string,
    customerId?: string,
  ) {
    const rows = await this.db
      .select({
        status: orders.status,
        count: sql<number>`count(*)`,
      })
      .from(orders)
      .where(
        and(
          eq(orders.companyId, companyId),
          eq(orders.storeId, storeId),
          visibleTo(scope),
          atLocation(locationId),
          customerId ? eq(orders.customerId, customerId) : undefined,
        ),
      )
      .groupBy(orders.status)
      .execute();

    const counts: Record<string, number> = {};
    let all = 0;

    for (const row of rows) {
      const n = Number(row.count ?? 0);
      counts[row.status as string] = n;
      all += n;
    }

    return { all, byStatus: counts };
  }

  async listOrders(
    companyId: string,
    q: ListOrdersInput,
    scope?: OrderLocationScope,
  ) {
    const limit = Number(q.limit ?? 50);
    const offset = Number(q.offset ?? 0);

    const where = and(
      eq(orders.companyId, companyId),
      eq(orders.storeId, q.storeId),
      visibleTo(scope),
      atLocation(q.locationId),
      q.customerId ? eq(orders.customerId, q.customerId) : undefined,
      q.status ? eq(orders.status, q.status as any) : undefined,
      q.channel ? eq(orders.channel, q.channel as any) : undefined,
      q.fromDate ? gte(orders.createdAt, new Date(q.fromDate)) : undefined,
      q.search
        ? or(
            ilike(orders.orderNumber, `%${q.search}%`),
            ilike(sql`${orders.id}::text`, `%${q.search}%`),
            ilike(sql`${orders.shippingAddress}::text`, `%${q.search}%`),
            trackingCodeMatch(q.search),
          )
        : undefined,
    );

    // rows + count share filters but not results — run in parallel.
    const [rows, [{ count }]] = await Promise.all([
      this.db
        .select()
        .from(orders)
        .where(where)
        .orderBy(desc(orders.createdAt), desc(orders.id))
        .limit(limit)
        .offset(offset)
        .execute(),
      this.db
        .select({ count: sql<number>`count(*)` })
        .from(orders)
        .where(where)
        .execute(),
    ]);

    const enrichedRows = await this.enrichOrderRows(companyId, rows);

    return { rows: enrichedRows, count: Number(count ?? 0), limit, offset };
  }

  /**
   * Keyset-paginated order listing for the external API — seeks via
   * (createdAt, id) instead of OFFSET so deep pages stay O(page), and
   * skips the COUNT(*) offset pagination needs.
   */
  async listOrdersKeyset(
    companyId: string,
    q: Omit<ListOrdersInput, 'offset'> & { cursor?: string },
  ) {
    const limit = Number(q.limit ?? 50);
    const cursor = q.cursor ? decodeCursor(q.cursor) : null;

    const where = and(
      eq(orders.companyId, companyId),
      eq(orders.storeId, q.storeId),
      q.status ? eq(orders.status, q.status as any) : undefined,
      q.channel ? eq(orders.channel, q.channel as any) : undefined,
      q.fromDate ? gte(orders.createdAt, new Date(q.fromDate)) : undefined,
      q.search
        ? or(
            ilike(orders.orderNumber, `%${q.search}%`),
            ilike(sql`${orders.id}::text`, `%${q.search}%`),
            ilike(sql`${orders.shippingAddress}::text`, `%${q.search}%`),
            trackingCodeMatch(q.search),
          )
        : undefined,
      cursor
        ? sql`(${orders.createdAt}, ${orders.id}) < (${cursor.t}::timestamptz, ${cursor.id}::uuid)`
        : undefined,
    );

    const rows = await this.db
      .select()
      .from(orders)
      .where(where)
      .orderBy(desc(orders.createdAt), desc(orders.id))
      .limit(limit + 1)
      .execute();

    const { data, nextCursor } = sliceCursorPage(
      rows as (typeof orders.$inferSelect)[],
      limit,
    );
    const enriched = await this.enrichOrderRows(companyId, data);

    return { data: enriched, nextCursor, limit };
  }

  private async enrichOrderRows(
    companyId: string,
    rows: (typeof orders.$inferSelect)[],
  ) {
    // ── Enrich with item count + first item name ──
    const orderIds = rows.map((o) => o.id);

    const itemSummaryMap = new Map<
      string,
      {
        itemCount: number;
        firstItemName: string | null;
        firstItemImageUrl: string | null;
        firstItemAppointmentAt: Date | null;
      }
    >();

    if (orderIds.length > 0) {
      const itemRows = await this.db
        .select({
          orderId: orderItems.orderId,
          name: orderItems.name,
          variantId: orderItems.variantId,
          // Product line items resolve through their variant/default image;
          // service (booking) line items have no variant at all, so those
          // joins simply miss and this falls through to the service's own
          // featured image instead — otherwise firstItemImageUrl was always
          // null for a booking-only order, forcing the placeholder icon.
          imageUrl: sql<
            string | null
          >`COALESCE(${productImages.url}, ${defaultImages.url}, ${media.url})`,
          appointmentAt: appointments.startAt,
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
        .leftJoin(
          services,
          and(
            eq(services.companyId, companyId),
            eq(services.id, orderItems.serviceId),
          ),
        )
        .leftJoin(
          media,
          and(eq(media.companyId, companyId), eq(media.id, services.imageId)),
        )
        .leftJoin(
          appointments,
          and(
            eq(appointments.companyId, companyId),
            eq(appointments.id, orderItems.appointmentId),
          ),
        )
        .where(
          and(
            eq(orderItems.companyId, companyId),
            sql`${orderItems.orderId} = ANY(${sql.raw(
              `ARRAY[${orderIds.map((id) => `'${id}'`).join(',')}]::uuid[]`,
            )})`,
          ),
        )
        .orderBy(orderItems.orderId, orderItems.createdAt)
        .execute();

      for (const row of itemRows) {
        const existing = itemSummaryMap.get(row.orderId);
        if (!existing) {
          itemSummaryMap.set(row.orderId, {
            itemCount: 1,
            firstItemName: row.name ?? null,
            firstItemImageUrl: row.imageUrl ?? null, // ← add
            firstItemAppointmentAt: row.appointmentAt ?? null,
          });
        } else {
          existing.itemCount += 1;
        }
      }
    }
    // ── Enrich with customer display name ──
    const customerIds = [
      ...new Set(rows.map((o) => o.customerId).filter(Boolean)),
    ] as string[];
    const customerNameMap = new Map<string, string>();
    if (customerIds.length > 0) {
      const customerRows = await this.db
        .select({ id: customers.id, displayName: customers.displayName })
        .from(customers)
        .where(
          and(
            eq(customers.companyId, companyId),
            sql`${customers.id} = ANY(${sql.raw(
              `ARRAY[${customerIds.map((id) => `'${id}'`).join(',')}]::uuid[]`,
            )})`,
          ),
        )
        .execute();
      for (const c of customerRows) {
        customerNameMap.set(c.id, c.displayName);
      }
    }

    // Each order's delivery, if it has one: the list shows "Delivered" for
    // a fulfilled order whose delivery has been handed over.
    const deliveryStatusMap = new Map<string, string>();
    if (orderIds.length > 0) {
      const deliveryRows = await this.db
        .select({
          orderId: orderDeliveries.orderId,
          status: orderDeliveries.status,
        })
        .from(orderDeliveries)
        .where(
          and(
            eq(orderDeliveries.companyId, companyId),
            inArray(orderDeliveries.orderId, orderIds),
          ),
        )
        .execute();
      for (const d of deliveryRows) deliveryStatusMap.set(d.orderId, d.status);
    }

    return rows.map((order) => {
      const summary = itemSummaryMap.get(order.id);
      return {
        ...order,
        deliveryStatus: deliveryStatusMap.get(order.id) ?? null,
        itemCount: summary?.itemCount ?? 0,
        firstItemName: summary?.firstItemName ?? null,
        firstItemImageUrl: summary?.firstItemImageUrl ?? null, // ← add
        firstItemAppointmentAt: summary?.firstItemAppointmentAt ?? null,
        customerName: order.customerId
          ? (customerNameMap.get(order.customerId) ?? null)
          : null,
      };
    });
  }

  // -----------------------
  // POST /orders/:id/pay
  // -----------------------
  async markPaid(companyId: string, orderId: string, user?: User, ip?: string) {
    let reinstated: Awaited<
      ReturnType<InventoryStockService['reinstateExpiredOrderInTx']>
    > | null = null;

    const result = await this.db.transaction(async (tx) => {
      // An order auto-cancelled when its stock hold ran out is brought back
      // first (stock re-reserved), so it can be marked paid like any other.
      reinstated = await this.stock.reinstateExpiredOrderInTx(
        tx,
        companyId,
        orderId,
      );

      const [before] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .for('update')
        .execute();

      if (!before) throw new NotFoundException('Order not found');
      if (before.status !== 'pending_payment') {
        throw new BadRequestException(
          'Only pending_payment orders can be marked paid',
        );
      }

      const [after] = await tx
        .update(orders)
        .set({ status: 'paid', updatedAt: new Date(), paidAt: new Date() })
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .returning()
        .execute();

      await tx.insert(orderEvents).values({
        companyId,
        orderId,
        type: 'marked_paid',
        fromStatus: before.status,
        toStatus: after.status,
        actorUserId: user?.id ?? null,
        ipAddress: ip ?? null,
        message: 'Order marked as paid',
      });

      return after;
    });

    await this.cache.bumpCompanyVersion(companyId);

    // Paid: an order going to an address now needs delivery.
    this.events.emit('order.changed', {
      companyId,
      orderId,
      actorId: user?.id ?? null,
    });

    const shortfalls = (reinstated as { shortfalls?: unknown[] } | null)
      ?.shortfalls;
    if (shortfalls?.length) {
      this.notifications
        .create({
          companyId,
          storeId: (result as any).storeId,
          type: 'stock_oversold',
          title: 'Paid order is short of stock',
          body: `Order #${(result as any).orderNumber ?? orderId} was paid after its stock hold expired, and ${shortfalls.length} item(s) have sold out since. Restock or refund.`,
          data: { orderId, shortfalls },
          channel: 'both',
        })
        .catch(console.error);
    }

    // Credit loyalty points for the paying customer (fire-and-forget)
    this.loyalty
      .creditForOrder(
        companyId,
        (result as any).customerId ?? null,
        orderId,
        Number((result as any).total ?? 0),
      )
      .catch(() => null);

    // ✅ notification
    this.notifications
      .create({
        companyId,
        storeId: (result as any).storeId,
        type: 'payment_received',
        title: 'Order marked as paid',
        body: `Order #${(result as any).orderNumber ?? orderId} has been marked as paid`,
        data: {
          orderId,
          orderNumber: (result as any).orderNumber ?? null,
        },
        channel: 'both',
      })
      .catch(console.error);

    // Money recognised against an order, by hand. The obvious thing to
    // query later when a total doesn't match what was banked.
    if (user) {
      await this.audit.logAction({
        action: 'update',
        entity: 'order',
        entityId: orderId,
        userId: user.id,
        companyId,
        ipAddress: ip,
        details: `Marked order #${(result as any).orderNumber ?? orderId} as paid`,
      });
    }

    return result;
  }

  // ─────────────────────────────────────────────
  // Record payment against an order.
  // Enterprise: routes through the linked invoice (recordInvoicePayment).
  // Free-Pro:   records directly against the order (recordOrderPayment).
  // ─────────────────────────────────────────────
  async recordPayment(
    companyId: string,
    orderId: string,
    dto: RecordOrderPaymentInput,
    userId: string,
  ) {
    // Enterprise: check for an unpaid invoice linked to this order
    const [inv] = await this.db
      .select({
        id: invoices.id,
        currency: invoices.currency,
        status: invoices.status,
      })
      .from(invoices)
      .where(
        and(
          eq(invoices.orderId, orderId),
          eq(invoices.type, 'invoice'),
          eq(invoices.companyId, companyId),
        ),
      )
      .limit(1)
      .execute();

    if (inv && inv.status !== 'paid' && inv.status !== 'void') {
      // This endpoint (POST /orders/:id/record-payment) is the order
      // page's "Record Payment" action — reachable from any plan, not just
      // Enterprise. Enterprise's own invoices are always auto-issued right
      // after creation (see pos.service.ts / manual-orders.service.ts's
      // submitForPayment), so in practice a still-draft invoice here means
      // a non-Enterprise company that opted into billing.invoicing_enabled
      // — the same "customer-facing invoicing without Enterprise" path
      // isInvoicingEnabled describes — landing on an order whose invoice
      // was created as a draft and never separately issued (that only
      // happens today via the dedicated invoice page's own "Issue
      // invoice" button, which this flow doesn't route through).
      //
      // Rather than surface recordInvoicePayment's "Issue invoice before
      // recording payment" as a dead end, issue it here automatically —
      // issueInvoice is idempotent on an already-issued invoice (returns
      // it as-is), so this is safe to call unconditionally rather than
      // adding a second draft-status branch.
      if (inv.status === 'draft') {
        await this.invoiceService.issueInvoice(
          inv.id,
          {},
          companyId,
          userId,
          undefined,
          { autoSyncZoho: false },
        );
      }

      return this.paymentService.recordInvoicePayment(
        {
          invoiceId: inv.id,
          amount: dto.amount,
          currency: inv.currency,
          method: dto.method,
          reference: dto.reference,
          bankAccountId: dto.bankAccountId,
          creditExtra: dto.creditExtra,
        },
        companyId,
        userId,
      );
    }

    const [order] = await this.db
      .select({
        currency: orders.currency,
        status: orders.status,
        storeId: orders.storeId,
      })
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.companyId, companyId)))
      .limit(1)
      .execute();

    if (!order) throw new NotFoundException('Order not found');

    // A WhatsApp checkout order has no invoice: checkout makes none while
    // nothing is paid. Where invoicing is on (always on Enterprise) the
    // invoice is the record of payment, so it's made and issued now, then
    // paid, as card checkout does at payment time. Enterprise's order page
    // only takes payment against an invoice, so without this its WhatsApp
    // orders could never be marked paid.
    if (
      !inv &&
      order.status === 'pending_whatsapp' &&
      (await this.companySettings.isPluginEnabled(companyId, 'invoicing'))
    ) {
      const issued = await this.db.transaction(async (tx) => {
        const draft = await this.invoiceService.createDraftFromOrder(
          {
            orderId,
            storeId: order.storeId ?? null,
            currency: order.currency,
            type: 'invoice',
          } as any,
          companyId,
          { tx },
        );
        return this.invoiceService.issueInvoice(
          draft.id,
          {},
          companyId,
          userId,
          { tx },
          { autoSyncZoho: false },
        );
      });

      return this.paymentService.recordInvoicePayment(
        {
          invoiceId: issued.id,
          amount: dto.amount,
          currency: issued.currency ?? order.currency,
          method: dto.method,
          reference: dto.reference,
          bankAccountId: dto.bankAccountId,
          creditExtra: dto.creditExtra,
        },
        companyId,
        userId,
      );
    }

    // Free-Pro: record directly against the order, no invoice.
    return this.paymentService.recordOrderPayment(
      {
        orderId,
        amount: dto.amount,
        currency: order.currency,
        method: dto.method,
        reference: dto.reference,
        bankAccountId: dto.bankAccountId,
        note: dto.note,
        creditExtra: dto.creditExtra,
      },
      companyId,
      userId,
    );
  }

  // ─────────────────────────────────────────────
  // Direct fulfillment. Self-serve tiers (Starter/Growth/Pro) always;
  // Enterprise only where the order's store allows it — otherwise
  // Enterprise uses the two-step dispatch workflow.
  // ─────────────────────────────────────────────
  async fulfillOrder(
    companyId: string,
    orderId: string,
    user?: User,
    ip?: string,
  ) {
    // Plan guard — Enterprise accounts go through dispatch unless the
    // order's store has stores.direct_fulfilment_enabled on. The strict
    // stock check at the origin below applies either way.
    const { directAllowed } = await this.directFulfilmentPolicy(
      companyId,
      orderId,
    );
    if (!directAllowed) {
      throw new BadRequestException(
        'Enterprise plan accounts use the dispatch workflow. Ask your warehouse team to confirm the dispatch.',
      );
    }

    const result = await this.db.transaction(async (tx) => {
      const [order] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .for('update')
        .execute();

      if (!order) throw new NotFoundException('Order not found');

      if (order.status !== 'paid' && order.status !== 'lay_buy') {
        throw new BadRequestException(
          'Only paid or lay-buy orders can be fulfilled',
        );
      }

      await this.reserveForDirectFulfilmentInTx(tx, companyId, order);

      await this.stock.fulfillOrderReservationsInTx(tx, companyId, orderId);

      const [updated] = await tx
        .update(orders)
        .set({
          status: 'fulfilled',
          fulfilledAt: new Date(),
          updatedAt: new Date(),
        })
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .returning()
        .execute();

      await tx.insert(orderEvents).values({
        companyId,
        orderId,
        type: 'dispatched',
        fromStatus: order.status,
        toStatus: 'fulfilled',
        actorUserId: user?.id ?? null,
        ipAddress: ip ?? null,
        message: 'Order fulfilled directly — stock deducted',
      });

      return updated;
    });

    await this.cache.bumpCompanyVersion(companyId);

    this.events.emit('order.fulfilled', {
      companyId,
      storeId: (result as any).storeId,
      orderId,
    });

    this.notifications
      .create({
        companyId,
        storeId: (result as any).storeId,
        type: 'order_fulfilled',
        title: 'Order fulfilled',
        body: `Order #${(result as any).orderNumber ?? orderId} has been fulfilled`,
        data: { orderId, orderNumber: (result as any).orderNumber ?? null },
        channel: 'both',
      })
      .catch(console.error);

    if (user) {
      await this.audit.logAction({
        action: 'update',
        entity: 'order',
        entityId: orderId,
        userId: user.id,
        companyId,
        ipAddress: ip,
        details: `Fulfilled order #${(result as any).orderNumber ?? orderId}`,
      });
    }

    return result;
  }

  /**
   * Holds every unit the order needs at its origin location, so it can be
   * fulfilled from there: re-reserves holds the sweep expired, then (for
   * an order holding nothing) reserves its lines. Strict — throws
   * BadRequestException when the origin is short. Shared by fulfillOrder
   * and getFulfilmentOptions' rolled-back dry run, so the order page and
   * the fulfilment itself can't disagree about stock.
   */
  private async reserveForDirectFulfilmentInTx(
    tx: db,
    companyId: string,
    order: typeof orders.$inferSelect,
  ) {
    const orderId = order.id;
    const origin = (order as any).originInventoryLocationId as string | null;
    if (!origin) {
      throw new BadRequestException(
        'Order is missing an inventory location — cannot deduct stock',
      );
    }

    const note = `Reserved for direct fulfillment of order ${(order as any).orderNumber ?? orderId}`;

    // Holds the sweep expired (then reinstated with a shortfall) must be
    // back in place before shipping — strict, since what isn't in stock
    // can't be fulfilled.
    await this.stock.reReserveExpiredInTx(tx, companyId, orderId, {
      strict: true,
      note,
    });

    // An order that already holds stock is fulfilled from exactly those
    // reservation rows — for bundles they are the component variants
    // checkout reserved, not the order's lines, and re-reserving by line
    // failed on the bundle product itself. Only an order holding nothing
    // (older data) reserves from its lines first, summed per variant.
    // Payment First always does: its hold comes from its lines, from its
    // first payment, and may be short of them; reserving tops it up.
    if (
      (order as any).fulfillmentModel === 'payment_first' ||
      !(await this.stock.hasActiveReservationsInTx(tx, companyId, orderId))
    ) {
      const items = await tx
        .select()
        .from(orderItems)
        .where(
          and(
            eq(orderItems.companyId, companyId),
            eq(orderItems.orderId, orderId),
          ),
        )
        .execute();

      for (const [variantId, qty] of sumQtyByVariant(items)) {
        await this.stock.reserveForOrderInTx(
          tx,
          companyId,
          orderId,
          origin,
          variantId,
          qty,
          note,
        );
      }
    }
  }

  /**
   * Whether an order may be fulfilled directly: always on plans without
   * dispatch; on Enterprise (which uses dispatch) only when the order's
   * store has direct fulfilment switched on.
   */
  private async directFulfilmentPolicy(companyId: string, orderId: string) {
    const [sub] = await this.db
      .select({ planName: subscriptionPlans.name })
      .from(companySubscriptions)
      .innerJoin(
        subscriptionPlans,
        eq(companySubscriptions.planId, subscriptionPlans.id),
      )
      .where(eq(companySubscriptions.companyId, companyId))
      .limit(1)
      .execute();
    const usesDispatch = isEnterprisePlan(sub?.planName);
    if (!usesDispatch) return { usesDispatch, directAllowed: true };

    const [row] = await this.db
      .select({ enabled: stores.directFulfilmentEnabled })
      .from(orders)
      .innerJoin(stores, eq(stores.id, orders.storeId))
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .limit(1)
      .execute();
    return { usesDispatch, directAllowed: row?.enabled === true };
  }

  /**
   * What the order page may offer: dispatch (Enterprise), direct
   * fulfilment, or both — and whether the origin location has the stock
   * right now. The stock answer runs fulfillOrder's own reservation in a
   * transaction that is always rolled back, so nothing is held or moved.
   */
  async getFulfilmentOptions(companyId: string, orderId: string) {
    const [order] = await this.db
      .select()
      .from(orders)
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .limit(1)
      .execute();
    if (!order) throw new NotFoundException('Order not found');

    const { usesDispatch, directAllowed } = await this.directFulfilmentPolicy(
      companyId,
      orderId,
    );

    let stockAtOrigin: boolean | null = null;
    let reason: string | null = null;
    if (
      directAllowed &&
      (order.status === 'paid' || order.status === 'lay_buy')
    ) {
      try {
        await this.db.transaction(async (tx) => {
          const [locked] = await tx
            .select()
            .from(orders)
            .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
            .for('update')
            .execute();
          await this.reserveForDirectFulfilmentInTx(tx, companyId, locked);
          // The held stock must still be on hand too: a count set below
          // what's held passes the reserve but fails the fulfil itself.
          await this.stock.fulfillOrderReservationsInTx(tx, companyId, orderId);
          throw new DryRunRollback();
        });
      } catch (err) {
        if (err instanceof DryRunRollback) {
          stockAtOrigin = true;
        } else if (err instanceof BadRequestException) {
          stockAtOrigin = false;
          reason = await this.shortAtOriginReason(companyId, order);
        } else {
          throw err;
        }
      }
    }

    return { usesDispatch, directAllowed, stockAtOrigin, reason };
  }

  private async shortAtOriginReason(
    companyId: string,
    order: typeof orders.$inferSelect,
  ) {
    const origin = (order as any).originInventoryLocationId as string | null;
    if (!origin) return 'This order has no location to ship from.';
    const [loc] = await this.db
      .select({ name: inventoryLocations.name })
      .from(inventoryLocations)
      .where(
        and(
          eq(inventoryLocations.companyId, companyId),
          eq(inventoryLocations.id, origin),
        ),
      )
      .limit(1)
      .execute();
    return `Not enough stock at ${loc?.name?.trim() || 'its location'} for this order.`;
  }

  async cancel(
    companyId: string,
    orderId: string,
    user?: User,
    ip?: string,
    opts?: { forceRefund?: boolean; refundNote?: string },
  ) {
    const result = await this.db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .for('update')
        .execute();

      if (!before) throw new NotFoundException('Order not found');

      const cancellableStatuses = [
        'pending_payment',
        'pending_whatsapp',
        'lay_buy',
        'paid',
        'awaiting_dispatch',
      ];
      if (!cancellableStatuses.includes(before.status)) {
        throw new BadRequestException(
          `Cannot cancel order with status: ${before.status}`,
        );
      }

      const [inv] = await tx
        .select({ id: invoices.id, paidMinor: invoices.paidMinor })
        .from(invoices)
        .where(
          and(
            eq(invoices.companyId, companyId),
            eq(invoices.orderId, orderId),
            eq(invoices.type, 'invoice'),
          ),
        )
        .execute();

      const paidMinor = Number(inv?.paidMinor ?? 0);

      if (paidMinor > 0 && !opts?.forceRefund) {
        throw new BadRequestException(
          `This order has already been paid. To cancel it, please confirm you want to process a refund.`,
        );
      }

      // Cancel pending dispatch if awaiting_dispatch
      if (before.status === 'awaiting_dispatch') {
        const [pendingDispatch] = await tx
          .select()
          .from(orderDispatches)
          .where(
            and(
              eq(orderDispatches.companyId, companyId),
              eq(orderDispatches.orderId, orderId),
              eq(orderDispatches.status, 'pending'),
            ),
          )
          .limit(1)
          .execute();

        if (pendingDispatch) {
          await tx
            .update(orderDispatches)
            .set({
              status: 'cancelled',
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(orderDispatches.companyId, companyId),
                eq(orderDispatches.id, pendingDispatch.id),
              ),
            )
            .execute();
        }
      }

      const newStatus =
        paidMinor > 0 && opts?.forceRefund ? 'refunded' : 'cancelled';

      // Void any draft or issued invoices for this order
      const orderInvoices = await tx
        .select({ id: invoices.id, status: invoices.status })
        .from(invoices)
        .where(
          and(
            eq(invoices.companyId, companyId),
            eq(invoices.orderId, orderId),
            eq(invoices.type, 'invoice'),
          ),
        )
        .execute();

      for (const inv of orderInvoices) {
        if (inv.status !== 'void') {
          await tx
            .update(invoices)
            .set({
              status: 'void' as any,
              voidedAt: new Date(),
              voidReason:
                newStatus === 'refunded'
                  ? 'Order cancelled and flagged for refund'
                  : 'Order cancelled',
              updatedAt: new Date(),
            })
            .where(eq(invoices.id, inv.id))
            .execute();
        }
      }

      // Release whatever the order actually holds, from its reservation
      // rows. Releasing by line item (as this used to, for stock_first
      // only) missed that checkout reserves a bundle's components rather
      // than the bundle, so cancelling a bundle order failed with "reserved
      // too low" — or released another order's stock.
      await this.stock.releaseOrderReservationsInTx(tx, companyId, orderId);

      const [after] = await tx
        .update(orders)
        .set({ status: newStatus as any, updatedAt: new Date() })
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .returning()
        .execute();

      await tx.insert(orderEvents).values({
        companyId,
        orderId,
        type: newStatus === 'refunded' ? 'refunded' : 'cancelled',
        fromStatus: before.status,
        toStatus: after.status,
        actorUserId: user?.id ?? null,
        ipAddress: ip ?? null,
        message:
          newStatus === 'refunded'
            ? `Order cancelled and flagged for refund${opts?.refundNote ? `: ${opts.refundNote}` : ''}`
            : 'Order cancelled',
      });

      return after;
    });

    await this.cache.bumpCompanyVersion(companyId);
    this.events.emit('order.changed', {
      companyId,
      orderId,
      actorId: user?.id ?? null,
    });

    // ✅ notification
    this.notifications
      .create({
        companyId,
        storeId: (result as any).storeId,
        type: 'order_cancelled',
        title:
          result.status === 'refunded'
            ? 'Order cancelled & refunded'
            : 'Order cancelled',
        body: `Order #${(result as any).orderNumber ?? orderId} has been ${result.status === 'refunded' ? 'cancelled and flagged for refund' : 'cancelled'}`,
        data: {
          orderId,
          orderNumber: (result as any).orderNumber ?? null,
          status: result.status,
        },
        channel: 'both',
      })
      .catch(console.error);

    // Cancellation moves stock back and may refund — the one order action
    // most likely to be disputed after the fact.
    if (user) {
      await this.audit.logAction({
        action: 'update',
        entity: 'order',
        entityId: orderId,
        userId: user.id,
        companyId,
        ipAddress: ip,
        details: `Cancelled order #${(result as any).orderNumber ?? orderId}`,
        changes: {
          status: result.status,
          forceRefund: opts?.forceRefund ?? false,
          refundNote: opts?.refundNote ?? null,
        },
      });
    }

    return result;
  }

  /**
   * The stock-return-and-refund-tag action for an already-fulfilled
   * order — deliberately separate from cancel() rather than an
   * extension of it, since cancel() only ever operates on pre-fulfilled
   * statuses (pending_payment/paid/awaiting_dispatch/etc) and its stock
   * step releases a *reservation*, which no longer exists once an order
   * is fulfilled (fulfillOrderReservationsInTx already deducted it from
   * both available and reserved). This restocks by adding straight back
   * to available via adjustInventoryInTx instead.
   *
   * Placeholder for the real Returns feature (see returns/exchanges
   * scoping): whole-order only, no partial-quantity/per-item return, no
   * real payment-gateway reversal — same "tag as refunded, no real
   * money movement" limitation cancel()'s forceRefund path already has.
   * The invoice is left alone (still issued/paid) rather than voided —
   * unlike cancel(), which voids an invoice that was never paid or is
   * being abandoned, a fulfilled order's invoice is a true paid record
   * of what happened and shouldn't be erased by a refund tag.
   */
  async refundFulfilledOrder(
    companyId: string,
    orderId: string,
    user?: User,
    ip?: string,
    opts?: { note?: string },
  ) {
    const result = await this.db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .for('update')
        .execute();

      if (!before) throw new NotFoundException('Order not found');

      if (before.status !== 'fulfilled') {
        throw new BadRequestException(
          `Cannot refund a fulfilled order with status: ${before.status}`,
        );
      }

      const items = await tx
        .select()
        .from(orderItems)
        .where(
          and(
            eq(orderItems.companyId, companyId),
            eq(orderItems.orderId, orderId),
          ),
        )
        .execute();

      const origin = (before as any).originInventoryLocationId;

      if (origin) {
        for (const it of items) {
          if (!it.variantId) continue;
          const qty = Number(it.quantity ?? 0);
          if (qty <= 0) continue;
          await this.stock.adjustInventoryInTx(
            tx,
            companyId,
            it.variantId,
            origin,
            qty,
            0,
          );
          // adjustInventoryInTx only writes inventoryItems — every
          // ledger caller elsewhere logs the movement itself right
          // after, which this was skipping (a restock with no visible
          // movement row anywhere).
          await this.ledger.logInTx(tx, {
            companyId,
            locationId: origin,
            productVariantId: it.variantId,
            type: 'return_restock',
            deltaAvailable: qty,
            ref: { refType: 'order', refId: orderId },
            note: 'Restocked from whole-order refund',
            actorUserId: user?.id ?? null,
            ipAddress: ip ?? null,
          });
        }
      }

      const [after] = await tx
        .update(orders)
        .set({ status: 'refunded' as any, updatedAt: new Date() })
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .returning()
        .execute();

      await tx.insert(orderEvents).values({
        companyId,
        orderId,
        type: 'refunded',
        fromStatus: before.status,
        toStatus: after.status,
        actorUserId: user?.id ?? null,
        ipAddress: ip ?? null,
        message: `Fulfilled order refunded — stock returned to inventory${opts?.note ? `: ${opts.note}` : ''}`,
      });

      return after;
    });

    await this.cache.bumpCompanyVersion(companyId);
    this.events.emit('order.changed', {
      companyId,
      orderId,
      actorId: user?.id ?? null,
    });

    this.notifications
      .create({
        companyId,
        storeId: (result as any).storeId,
        type: 'order_cancelled',
        title: 'Order refunded',
        body: `Order #${(result as any).orderNumber ?? orderId} has been refunded — stock returned to inventory`,
        data: {
          orderId,
          orderNumber: (result as any).orderNumber ?? null,
          status: result.status,
        },
        channel: 'both',
      })
      .catch(console.error);

    if (user) {
      await this.audit.logAction({
        action: 'update',
        entity: 'order',
        entityId: orderId,
        userId: user.id,
        companyId,
        ipAddress: ip,
        details: `Refunded fulfilled order #${(result as any).orderNumber ?? orderId} — stock returned`,
        changes: {
          status: result.status,
          note: opts?.note ?? null,
        },
      });
    }

    return result;
  }

  // In orders.service.ts — add this method

  async convertToLayBuy(
    companyId: string,
    orderId: string,
    user?: User,
    ip?: string,
  ) {
    const result = await this.db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .for('update')
        .execute();

      if (!before) throw new NotFoundException('Order not found');
      if (before.status !== 'pending_payment' && before.status !== 'draft') {
        throw new BadRequestException(
          'Only pending_payment or draft orders can be converted to lay-buy',
        );
      }

      const [after] = await tx
        .update(orders)
        .set({ status: 'lay_buy', updatedAt: new Date() })
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .returning()
        .execute();

      await tx.insert(orderEvents).values({
        companyId,
        orderId,
        type: 'converted_to_lay_buy',
        fromStatus: before.status,
        toStatus: after.status,
        actorUserId: user?.id ?? null,
        ipAddress: ip ?? null,
        message: 'Order converted to lay-buy — fulfillment before payment',
      });

      return after;
    });

    await this.cache.bumpCompanyVersion(companyId);
    return result;
  }

  async updateCustomerAndShipping(
    companyId: string,
    orderId: string,
    payload: {
      customerId?: string;
      createCustomer?: {
        email: string;
        firstName?: string;
        lastName?: string;
        phone?: string;
      };
      shippingAddressId?: string;
      billingAddressId?: string | null;
      shippingRateId?: string | null;
    },
    user?: User,
    ip?: string,
  ) {
    const result = await this.db.transaction(async (tx) => {
      const [order] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .for('update')
        .execute();

      if (!order) {
        throw new NotFoundException('Order not found');
      }

      if (order.status === 'cancelled') {
        throw new BadRequestException(
          'Customer/shipping cannot be changed for this order status',
        );
      }

      let customerId = payload.customerId ?? null;

      if (!customerId && payload.createCustomer) {
        const email = payload.createCustomer.email.trim().toLowerCase();

        const existingCustomer = await tx.query.customers.findFirst({
          where: and(
            eq(customers.companyId, companyId),
            eq(customers.billingEmail, email),
          ),
        });

        if (existingCustomer) {
          customerId = existingCustomer.id;
        } else {
          const displayName = [
            payload.createCustomer.firstName,
            payload.createCustomer.lastName,
          ]
            .filter(Boolean)
            .join(' ')
            .trim();

          const [createdCustomer] = await tx
            .insert(customers)
            .values({
              companyId,
              storeId: order.storeId,
              billingEmail: email,
              firstName: payload.createCustomer.firstName ?? null,
              lastName: payload.createCustomer.lastName ?? null,
              displayName: displayName || email,
              phone: payload.createCustomer.phone ?? null,
              isActive: true,
            })
            .returning()
            .execute();

          customerId = createdCustomer.id;
        }
      }

      if (!customerId) {
        throw new BadRequestException(
          'customerId or createCustomer is required',
        );
      }

      const customer = await tx.query.customers.findFirst({
        where: and(
          eq(customers.companyId, companyId),
          eq(customers.id, customerId),
        ),
      });

      if (!customer) {
        throw new BadRequestException('Customer not found');
      }

      if (customer.storeId && customer.storeId !== order.storeId) {
        throw new BadRequestException('Customer does not belong to this store');
      }

      const customerAddressRows = await tx
        .select()
        .from(customerAddresses)
        .where(
          and(
            eq(customerAddresses.companyId, companyId),
            eq(customerAddresses.customerId, customerId),
          ),
        )
        .execute();

      // A finished sale or a till sale only needs to say who it was for. Its
      // addresses, delivery and fee stay as they are, and the customer
      // doesn't need an address saved: a shop often adds one with a phone
      // number after the sale. Loyalty stays out of this too: the money has
      // already been taken, so a late customer earns nothing on the sale.
      const customerOnly =
        isFinishedOrder(order.status) ||
        order.soldAtTill ||
        (!customerAddressRows.length && !payload.shippingAddressId);

      const customerName =
        customer.displayName?.trim() ||
        customer.billingEmail?.trim() ||
        'a customer';
      const customerMessage = order.customerId
        ? `Customer changed to ${customerName}`
        : `Customer added: ${customerName}`;

      if (customerOnly) {
        const [updated] = await tx
          .update(orders)
          .set({ customerId, updatedAt: new Date() })
          .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
          .returning()
          .execute();

        await tx.insert(orderEvents).values({
          companyId,
          orderId,
          type: 'customer_updated',
          actorUserId: user?.id ?? null,
          ipAddress: ip ?? null,
          message: customerMessage,
        });

        return updated;
      }

      if (!customerAddressRows.length) {
        throw new BadRequestException('Customer has no saved addresses');
      }

      const shippingAddress = payload.shippingAddressId
        ? (customerAddressRows.find(
            (a) => a.id === payload.shippingAddressId,
          ) ?? null)
        : (customerAddressRows.find((a) => a.isDefaultShipping) ??
          customerAddressRows[0] ??
          null);

      if (!shippingAddress) {
        throw new BadRequestException(
          'Shipping address not found for customer',
        );
      }

      let billingAddress = payload.billingAddressId
        ? (customerAddressRows.find((a) => a.id === payload.billingAddressId) ??
          null)
        : (customerAddressRows.find((a) => a.isDefaultBilling) ??
          shippingAddress);

      if (!billingAddress) {
        billingAddress = shippingAddress;
      }

      const shippingSnapshot = {
        ...orderAddressFromSaved(shippingAddress, customer),
        isDefaultShipping: shippingAddress.isDefaultShipping ?? false,
      };

      const billingSnapshot = {
        ...orderAddressFromSaved(billingAddress, customer),
        isDefaultBilling: billingAddress.isDefaultBilling ?? false,
      };

      // Only who and where. The delivery fee, method and choice stay as
      // set: this used to re-quote shipping from a stub that always said
      // 0, so changing the customer wiped a fee someone had entered. An
      // order nobody has decided on becomes a delivery once it has an
      // address; a pickup or in-store order stays one.
      const [updated] = await tx
        .update(orders)
        .set({
          customerId,
          shippingAddress: shippingSnapshot as any,
          billingAddress: billingSnapshot as any,
          deliveryMethodType: order.deliveryMethodType ?? 'shipping',
          updatedAt: new Date(),
        })
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .returning()
        .execute();

      // Adding or changing the customer brings their addresses with it, so
      // that's what the history says. Only new addresses read as shipping.
      const sameCustomer = order.customerId === customerId;
      await tx.insert(orderEvents).values({
        companyId,
        orderId,
        type: sameCustomer ? 'shipping_updated' : 'customer_updated',
        actorUserId: user?.id ?? null,
        ipAddress: ip ?? null,
        message: sameCustomer
          ? 'Shipping and billing addresses updated'
          : customerMessage,
      });

      return updated;
    });

    // An undecided order becomes a delivery when it gets an address.
    this.events.emit('order.changed', {
      companyId,
      orderId,
      actorId: user?.id ?? null,
    });
    return result;
  }

  async updateShippingFee(
    companyId: string,
    orderId: string,
    shippingAmount: number,
    user?: User,
    ip?: string,
    ctx?: { tx?: db; allowPaid?: boolean },
  ) {
    const run = async (tx: db) => {
      const [order] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .for('update')
        .execute();

      if (!order) throw new NotFoundException('Order not found');

      if (['fulfilled', 'cancelled', 'refunded'].includes(order.status)) {
        throw new BadRequestException(
          `Cannot update shipping on a ${order.status} order`,
        );
      }
      // A paid order's fee changes only through OrderEditsService: less
      // goes on store credit, more is owed.
      if (!(ctx?.allowPaid && order.status === 'paid')) {
        assertOrderTotalsEditable(order.status);
      }

      if (shippingAmount < 0) {
        throw new BadRequestException('Shipping amount cannot be negative');
      }

      // A fee means it's being delivered: a till sale with a delivery
      // charge, or an order someone hadn't decided on yet.
      const becomesDelivery =
        shippingAmount > 0 && order.deliveryMethodType !== 'shipping';

      await tx
        .update(orders)
        .set({
          ...this.shippingFeeTotals(order, shippingAmount),
          ...(becomesDelivery
            ? {
                deliveryMethodType: 'shipping',
                pickupLocationId: null,
                shippingMethodLabel: null,
              }
            : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .execute();

      await tx.insert(orderEvents).values({
        companyId,
        orderId,
        type: 'shipping_updated',
        actorUserId: user?.id ?? null,
        ipAddress: ip ?? null,
        message: `Shipping fee updated to ${shippingAmount}`,
      });

      const [updated] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .execute();

      return updated;
    };

    const result = ctx?.tx ? await run(ctx.tx) : await this.db.transaction(run);
    await this.cache.bumpCompanyVersion(companyId);
    return result;
  }

  /**
   * Whether setDelivery would change a paid order's fee (Pickup or In
   * store drop it to nothing, a new fee raises or lowers it). Such a change
   * goes through OrderEditsService, like any change to what it costs.
   */
  async deliveryChangesPaidFee(
    companyId: string,
    orderId: string,
    input: SetOrderDeliveryInput,
  ): Promise<boolean> {
    const [order] = await this.db
      .select({ status: orders.status, shippingTotal: orders.shippingTotal })
      .from(orders)
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .limit(1)
      .execute();
    if (!order || order.status !== 'paid') return false;
    const currentFee = Number(order.shippingTotal ?? 0);
    const fee = input.type === 'shipping' ? (input.fee ?? currentFee) : 0;
    return fee !== currentFee;
  }

  /**
   * Record how the order reaches the customer. Shipping keeps the fee it
   * has unless a new one is given; pickup and in-store orders carry none.
   * The choice itself can change on any order but a cancelled one (a
   * fulfilled order's record can still be put right), but a fee change
   * follows the same rules as the shipping-fee editor. feeChanged tells
   * the caller to resync the invoice.
   */
  async setDelivery(
    companyId: string,
    orderId: string,
    input: SetOrderDeliveryInput,
    user?: User,
    ip?: string,
    ctx?: { tx?: db; allowPaid?: boolean },
  ) {
    const run = async (tx: db) => {
      const [order] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .for('update')
        .execute();

      if (!order) throw new NotFoundException('Order not found');
      if (order.status === 'cancelled') {
        throw new BadRequestException(
          'Delivery cannot be changed on a cancelled order',
        );
      }

      const currentFee = Number(order.shippingTotal ?? 0);
      const fee = input.type === 'shipping' ? (input.fee ?? currentFee) : 0;
      if (fee < 0) {
        throw new BadRequestException('Delivery fee cannot be negative');
      }
      const feeChanged = fee !== currentFee;
      if (feeChanged) {
        if (
          ['fulfilled', 'refunded', 'partially_refunded'].includes(order.status)
        ) {
          throw new BadRequestException(
            `The delivery fee cannot change on a ${order.status.replace('_', ' ')} order`,
          );
        }
        // Paid: through OrderEditsService (see updateShippingFee).
        if (!(ctx?.allowPaid && order.status === 'paid')) {
          assertOrderTotalsEditable(order.status);
        }
      }

      let pickupLocationId: string | null = null;
      let label: string | null = null;
      if (input.type === 'pickup') {
        const [pickup] = input.pickupLocationId
          ? await tx
              .select({ id: pickupLocations.id, name: pickupLocations.name })
              .from(pickupLocations)
              .where(
                and(
                  eq(pickupLocations.companyId, companyId),
                  eq(pickupLocations.storeId, order.storeId),
                  eq(pickupLocations.id, input.pickupLocationId),
                ),
              )
              .limit(1)
              .execute()
          : [];
        if (!pickup) {
          throw new BadRequestException(
            "Choose one of this store's pickup locations",
          );
        }
        pickupLocationId = pickup.id;
        // Same label the online checkout gives a pickup order.
        label = `Pickup - ${pickup.name}`;
      } else if (input.type === 'shipping') {
        label = input.methodLabel?.trim() || null;
      }

      const [updated] = await tx
        .update(orders)
        .set({
          deliveryMethodType: input.type,
          pickupLocationId,
          shippingMethodLabel: label,
          ...(feeChanged ? this.shippingFeeTotals(order, fee) : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .returning()
        .execute();

      const described =
        input.type === 'in_store'
          ? 'In store'
          : input.type === 'pickup'
            ? label
            : ['Delivery', label].filter(Boolean).join(' · ');
      await tx.insert(orderEvents).values({
        companyId,
        orderId,
        type: 'delivery_updated',
        actorUserId: user?.id ?? null,
        ipAddress: ip ?? null,
        message: feeChanged
          ? `Delivery set to ${described}, fee ${fee}`
          : `Delivery set to ${described}`,
      });

      return { order: updated, feeChanged };
    };

    const result = ctx?.tx ? await run(ctx.tx) : await this.db.transaction(run);
    await this.cache.bumpCompanyVersion(companyId);
    this.events.emit('order.changed', {
      companyId,
      orderId,
      actorId: user?.id ?? null,
    });
    return result;
  }

  /**
   * Puts right the channel of an order entered by hand (a WhatsApp sale
   * recorded as Instagram) or of a till sale (a WhatsApp customer rung up
   * at the till), so "sales by channel" counts it where the customer came
   * from. Website orders keep theirs (channelLockedReason). Nothing else on
   * the order changes: a till sale stays soldAtTill, so the till's takings
   * still count it.
   */
  async setChannel(
    companyId: string,
    orderId: string,
    channel: SalesChannel,
    user?: User,
    ip?: string,
  ) {
    const result = await this.db.transaction(async (tx) => {
      const [order] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .for('update')
        .execute();

      if (!order) throw new NotFoundException('Order not found');
      const locked = channelLockedReason(
        {
          channel: order.channel,
          checkoutId: order.checkoutId ?? null,
          status: order.status,
          soldAtTill: order.soldAtTill,
        },
        channel,
      );
      if (locked) throw new BadRequestException(locked);
      if (order.channel === channel) return { order, changed: false };

      const [updated] = await tx
        .update(orders)
        .set({ channel, updatedAt: new Date() })
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .returning()
        .execute();

      const label = (c: string) => CHANNEL_LABELS[c] ?? c;
      await tx.insert(orderEvents).values({
        companyId,
        orderId,
        type: 'channel_updated',
        actorUserId: user?.id ?? null,
        ipAddress: ip ?? null,
        message: `Channel changed from ${label(order.channel)} to ${label(channel)}`,
      });

      return { order: updated, changed: true };
    });

    // Sales by channel is cached per company.
    if (result.changed) await this.cache.bumpCompanyVersion(companyId);
    return result.order;
  }

  /** The order's totals with its delivery fee set to `amount`. */
  private shippingFeeTotals(order: typeof orders.$inferSelect, amount: number) {
    const shippingTotalMinor = Math.round(amount * 100);
    const totalNum =
      Number(order.subtotal ?? 0) + amount - Number(order.discountTotal ?? 0);
    const totalMinor =
      Number(order.subtotalMinor ?? 0) +
      shippingTotalMinor -
      Number(order.discountTotalMinor ?? 0);

    return {
      shippingTotal: String(amount) as any,
      shippingTotalMinor: shippingTotalMinor as any,
      total: Math.max(totalNum, 0).toFixed(2) as any,
      totalMinor: Math.max(totalMinor, 0) as any,
    };
  }
}
