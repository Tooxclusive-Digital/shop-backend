import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { aliasedTable, and, desc, eq, gte, ilike, or, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { InvoiceService } from 'src/domains/billing/invoice/invoice.service';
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
  invoices,
  payments,
  paymentFiles,
  customers,
  customerAddresses,
  orderDispatches,
  companySubscriptions,
  subscriptionPlans,
  inventoryLocations,
  services,
  media,
  appointments,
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
import { PaymentService } from 'src/domains/billing/payment/services/payment.service';
import { LoyaltyService } from 'src/domains/loyalty/loyalty.service';
import { RecordOrderPaymentInput } from './input/record-order-payment.type';
import { isEnterprisePlan } from 'src/domains/subscriptions/plan-tier';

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
  ) {}

  // -----------------------
  // GET /orders/:id
  // -----------------------
  async getOrder(companyId: string, orderId: string) {
    const order = await this.db
      .select()
      .from(orders)
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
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

    const events = await this.db
      .select()
      .from(orderEvents)
      .where(
        and(
          eq(orderEvents.companyId, companyId),
          eq(orderEvents.orderId, orderId),
        ),
      )
      .orderBy(desc(orderEvents.createdAt))
      .execute();

    return {
      ...order[0],
      originLocationName,
      items: [...items, ...customItems],
      events,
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

    const events = await this.db
      .select()
      .from(orderEvents)
      .where(
        and(
          eq(orderEvents.companyId, companyId),
          eq(orderEvents.orderId, orderId),
        ),
      )
      .orderBy(desc(orderEvents.createdAt))
      .execute();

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
    let lastEvidenceUrl: string | null = null;

    if (payment?.id) {
      const evidenceRows = await this.db
        .select({
          id: paymentFiles.id,
          url: paymentFiles.url,
          createdAt: paymentFiles.createdAt,
        })
        .from(paymentFiles)
        .where(
          and(
            eq(paymentFiles.companyId, companyId),
            eq(paymentFiles.paymentId, payment.id),
          ),
        )
        .orderBy(desc(paymentFiles.createdAt))
        .execute();

      evidenceCount = evidenceRows.length;
      lastEvidenceUrl = evidenceRows?.[0]?.url ?? null;
    }

    return {
      ...order,
      items: [...items, ...customItems],
      events,
      payment: payment ? { ...payment, evidenceCount, lastEvidenceUrl } : null,
      alreadyPaidMinor,
      remainingMinor,
      amountDueNowMinor,
    };
  }

  // -----------------------
  // GET /orders
  // -----------------------
  /**
   * One grouped-count query for every status tab, instead of the admin UI
   * firing a separate full listOrders() call (with its row fetch + item
   * enrichment) per tab just to read `count`.
   */
  async getStatusCounts(companyId: string, storeId: string) {
    const rows = await this.db
      .select({
        status: orders.status,
        count: sql<number>`count(*)`,
      })
      .from(orders)
      .where(and(eq(orders.companyId, companyId), eq(orders.storeId, storeId)))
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

  async listOrders(companyId: string, q: ListOrdersInput) {
    const limit = Number(q.limit ?? 50);
    const offset = Number(q.offset ?? 0);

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

    return rows.map((order) => {
      const summary = itemSummaryMap.get(order.id);
      return {
        ...order,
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
        and(eq(invoices.orderId, orderId), eq(invoices.companyId, companyId)),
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
        },
        companyId,
        userId,
      );
    }

    // Free-Pro: record directly against the order, no invoice
    const [order] = await this.db
      .select({ currency: orders.currency })
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.companyId, companyId)))
      .limit(1)
      .execute();

    if (!order) throw new NotFoundException('Order not found');

    // TODO: for pending_whatsapp orders, this is where an automated
    // payment-link generation flow would plug in instead of (or ahead of)
    // manual recording — e.g. generating a Paystack payment link and
    // sending it back to the merchant/customer. For now merchants confirm
    // payment manually via this same endpoint, same as any other order.
    return this.paymentService.recordOrderPayment(
      {
        orderId,
        amount: dto.amount,
        currency: order.currency,
        method: dto.method,
        reference: dto.reference,
        note: dto.note,
      },
      companyId,
      userId,
    );
  }

  // ─────────────────────────────────────────────
  // Direct fulfillment (self-serve tiers only — Starter/Growth/Pro).
  // Enterprise accounts must use the two-step dispatch workflow.
  // ─────────────────────────────────────────────
  async fulfillOrder(
    companyId: string,
    orderId: string,
    user?: User,
    ip?: string,
  ) {
    // Plan guard — Enterprise accounts must go through dispatch. Was
    // previously checking planName === 'Custom', a string that matched no
    // real plan (the actual Enterprise plan name is 'Enterprise' — see
    // ENTERPRISE_PLAN_NAME), so this gate never actually fired.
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

    if (isEnterprisePlan(sub?.planName)) {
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
      // (payment_first, or older data) reserves from its lines first,
      // summed per variant.
      if (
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
          and(eq(invoices.companyId, companyId), eq(invoices.orderId, orderId)),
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
          and(eq(invoices.companyId, companyId), eq(invoices.orderId, orderId)),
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
    return this.db.transaction(async (tx) => {
      const [order] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .for('update')
        .execute();

      if (!order) {
        throw new NotFoundException('Order not found');
      }

      if (order.status === 'fulfilled' || order.status === 'cancelled') {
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

      const orderItemsRows = await tx
        .select({
          quantity: orderItems.quantity,
          weight: productVariants.weight,
        })
        .from(orderItems)
        .leftJoin(
          productVariants,
          and(
            eq(productVariants.companyId, orderItems.companyId),
            eq(productVariants.id, orderItems.variantId),
          ),
        )
        .where(
          and(
            eq(orderItems.companyId, companyId),
            eq(orderItems.orderId, orderId),
          ),
        )
        .execute();

      const totalWeightGrams = orderItemsRows.reduce((sum, row) => {
        const qty = Number(row.quantity ?? 0);
        const weight = Number(row.weight ?? 0);
        return sum + qty * weight;
      }, 0);

      const shippingQuote = await this.getShippingQuoteForOrder(companyId, {
        storeId: order.storeId,
        shippingAddress,
        totalWeightGrams,
        shippingRateId: payload.shippingRateId ?? null,
      });

      const subtotal = Number(order.subtotal ?? 0);
      const taxTotal = Number(order.taxTotal ?? 0);
      const discountTotal = Number(order.discountTotal ?? 0);
      const shippingTotal = Number(shippingQuote.amount ?? 0);
      const total = subtotal + taxTotal + shippingTotal - discountTotal;

      const subtotalMinor = Number(order.subtotalMinor ?? 0);
      const taxTotalMinor = Number(order.taxTotalMinor ?? 0);
      const discountTotalMinor = Number(order.discountTotalMinor ?? 0);
      const shippingTotalMinor = Math.round(shippingTotal * 100);
      const totalMinor =
        subtotalMinor + taxTotalMinor + shippingTotalMinor - discountTotalMinor;

      const shippingSnapshot = {
        customerAddressId: shippingAddress.id,
        label: shippingAddress.label ?? null,
        firstName: shippingAddress.firstName ?? null,
        lastName: shippingAddress.lastName ?? null,
        email: customer.billingEmail ?? null,
        phone: shippingAddress.phone ?? customer.phone ?? null,
        address1: shippingAddress.line1 ?? null,
        address2: shippingAddress.line2 ?? null,
        city: shippingAddress.city ?? null,
        state: shippingAddress.state ?? null,
        postalCode: shippingAddress.postalCode ?? null,
        country: shippingAddress.country ?? null,
        isDefaultShipping: shippingAddress.isDefaultShipping ?? false,
      };

      const billingSnapshot = {
        customerAddressId: billingAddress.id,
        label: billingAddress.label ?? null,
        firstName: billingAddress.firstName ?? null,
        lastName: billingAddress.lastName ?? null,
        email: customer.billingEmail ?? null,
        phone: billingAddress.phone ?? customer.phone ?? null,
        address1: billingAddress.line1 ?? null,
        address2: billingAddress.line2 ?? null,
        city: billingAddress.city ?? null,
        state: billingAddress.state ?? null,
        postalCode: billingAddress.postalCode ?? null,
        country: billingAddress.country ?? null,
        isDefaultBilling: billingAddress.isDefaultBilling ?? false,
      };

      const shippingQuoteSnapshot = shippingQuote
        ? {
            zone: null,
            rate: null,
            amount: shippingQuote.amount ?? 0,
            totalWeightGrams,
          }
        : null;

      const [updated] = await tx
        .update(orders)
        .set({
          customerId,
          shippingZoneId: null,
          selectedShippingRateId: null,
          shippingAddress: shippingSnapshot as any,
          billingAddress: billingSnapshot as any,
          shippingMethodLabel: null,
          deliveryMethodType: 'shipping',
          shippingQuote: shippingQuoteSnapshot as any,
          shippingTotal: String(shippingTotal) as any,
          total: String(total) as any,
          shippingTotalMinor,
          totalMinor,
          updatedAt: new Date(),
        })
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .returning()
        .execute();

      await tx.insert(orderEvents).values({
        companyId,
        orderId,
        type: 'shipping_updated',
        actorUserId: user?.id ?? null,
        ipAddress: ip ?? null,
        message: 'Order customer/shipping details updated',
      });

      return updated;
    });
  }

  async updateShippingFee(
    companyId: string,
    orderId: string,
    shippingAmount: number,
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

      if (['fulfilled', 'cancelled', 'refunded'].includes(order.status)) {
        throw new BadRequestException(
          `Cannot update shipping on a ${order.status} order`,
        );
      }

      if (shippingAmount < 0) {
        throw new BadRequestException('Shipping amount cannot be negative');
      }

      const subtotalNum = Number(order.subtotal ?? 0);
      const discountNum = Number(order.discountTotal ?? 0);
      const shippingTotalMinor = Math.round(shippingAmount * 100);
      const totalNum = subtotalNum + shippingAmount - discountNum;

      const subtotalMinor = Number((order as any).subtotalMinor ?? 0);
      const discountTotalMinor = Number((order as any).discountTotalMinor ?? 0);
      const totalMinor =
        subtotalMinor + shippingTotalMinor - discountTotalMinor;

      await tx
        .update(orders)
        .set({
          shippingTotal: String(shippingAmount) as any,
          shippingTotalMinor: shippingTotalMinor as any,
          total: Math.max(totalNum, 0).toFixed(2) as any,
          totalMinor: Math.max(totalMinor, 0) as any,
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
    });

    await this.cache.bumpCompanyVersion(companyId);
    return result;
  }

  private async getShippingQuoteForOrder(
    _companyId: string,
    _args: {
      storeId: string;
      shippingAddress: {
        country?: string | null;
        state?: string | null;
        city?: string | null;
      };
      totalWeightGrams: number;
      shippingRateId?: string | null;
    },
  ) {
    return { zone: null, rate: null, amount: 0 };
  }
}
