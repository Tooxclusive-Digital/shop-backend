import {
  BadRequestException,
  Inject,
  Injectable,
  Optional,
  NotFoundException,
} from '@nestjs/common';
import { DomainEvents } from 'src/infrastructure/events/domain-events';
import { and, eq, inArray } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  orderEvents,
  orderItems,
  orders,
  refundItems,
  refunds,
} from 'src/infrastructure/drizzle/schema';
import { InventoryStockService } from '../inventory/services/inventory-stock.service';
import { InventoryLedgerService } from '../inventory/services/inventory-ledger.service';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { NotificationsService } from 'src/domains/notification/in-app/notifications.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import { stockLinesOf } from 'src/domains/catalog/utils/bundle-selections';
import { lineUnitMinor } from './order-line-money';
import { CreditNotesService } from 'src/domains/billing/invoice/credit-notes.service';

// Local convention, matching manual-orders.service.ts and
// discount-validation.service.ts — Drizzle's transaction callback type
// isn't exported centrally.
type TxOrDb = db;

type RefundLineInput = {
  orderItemId: string;
  quantity: number;
  /** Restock this line's returned quantity. Defaults to true — the
   * common case is "the item came back and is sellable again"; a
   * merchant explicitly opts out for damaged/discarded goods. */
  restock?: boolean;
};

type CreateRefundInput = {
  items: RefundLineInput[];
  reason: string;
  note?: string;
  paymentId?: string;
  restockLocationId?: string;
  /** Set when called from ReturnsService.processReturn — see
   * createRefundInTx's comment on what this changes. */
  returnId?: string;
  /** 'store_credit': the value goes on the customer's store credit and no
   * money leaves the store. The caller issues the credit. */
  destination?: 'original' | 'store_credit';
  /** No credit note: the caller issues one covering this (an exchange). */
  skipCreditNote?: boolean;
};

/**
 * Phase 1 of the returns/exchanges plan (docs/pos-gaps/refund-plan.md) —
 * a flat, line-item-aware refund record. Phase 2 (ReturnsService) layers
 * the two-step request/process flow on top of this, resolving a Return's
 * line items through createRefundInTx below. No exchange resolution yet
 * (Phase 3).
 *
 * Deliberately does not call any payment gateway and never touches
 * `payments.status` — decided 2026-09-24 not to integrate with Paystack's
 * refund API. The merchant has already given the money back, by whatever
 * means, outside this system; this service records what was refunded and
 * performs the two things that must happen here regardless: return the
 * stock, and correct the order's numbers so reporting stays honest.
 */
@Injectable()
export class RefundsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly stock: InventoryStockService,
    private readonly ledger: InventoryLedgerService,
    private readonly cache: CacheService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditLogService,
    @Optional() private readonly events?: DomainEvents,
    @Optional() private readonly creditNotes?: CreditNotesService,
  ) {}

  async createRefund(
    companyId: string,
    orderId: string,
    input: CreateRefundInput,
    user?: User,
    ip?: string,
  ) {
    const result = await this.db.transaction(async (tx) =>
      this.createRefundInTx(tx, companyId, orderId, input, user, ip),
    );

    await this.afterRefund(result, orderId, user, ip);

    return result;
  }

  /**
   * The transactional core of createRefund, exposed so
   * ReturnsService.processReturn (Phase 2) can run it as one step inside
   * its own transaction instead of nesting a second `db.transaction()` —
   * Drizzle supports nested transactions via savepoints (used elsewhere
   * in this codebase), but a shared in-tx helper is simpler and avoids
   * relying on that.
   *
   * The order-status gate below ('fulfilled' or already
   * 'partially_refunded') is unchanged whether called directly or via a
   * return — a return arriving here already passed
   * ReturnsService.requestReturn's own check when first opened, and the
   * order's status may have legitimately moved to 'partially_refunded'
   * since then, which this list already allows for either caller.
   *
   * Caller (this method or ReturnsService) is responsible for its own
   * post-commit notification/audit — this only returns the row data.
   */
  async createRefundInTx(
    tx: TxOrDb,
    companyId: string,
    orderId: string,
    input: CreateRefundInput,
    user?: User,
    ip?: string,
  ) {
    if (!input.items?.length) {
      throw new BadRequestException('A refund needs at least one item');
    }

    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .for('update')
      .execute();

    if (!order) throw new NotFoundException('Order not found');

    if (!['fulfilled', 'partially_refunded'].includes(order.status)) {
      throw new BadRequestException(
        `Cannot refund an order with status: ${order.status}`,
      );
    }

    const orderItemIds = input.items.map((i) => i.orderItemId);
    const lines = await tx
      .select()
      .from(orderItems)
      .where(
        and(
          eq(orderItems.companyId, companyId),
          eq(orderItems.orderId, orderId),
          inArray(orderItems.id, orderItemIds),
        ),
      )
      .for('update')
      .execute();

    const byId = new Map(lines.map((l) => [l.id, l]));

    // Every requested line must belong to this order — silently
    // dropping an unmatched id would let a caller refund against the
    // wrong order's line by mistake.
    for (const item of input.items) {
      if (!byId.has(item.orderItemId)) {
        throw new BadRequestException(
          `Order item ${item.orderItemId} does not belong to this order`,
        );
      }
    }

    let amountMinor = 0;
    const refundItemRows: {
      orderItemId: string;
      quantity: number;
      amountMinor: number;
    }[] = [];
    // Per-line restock deltas, keyed by variant — merged so a variant
    // appearing on more than one refunded line adjusts stock once.
    const restockByVariant = new Map<string, number>();

    for (const item of input.items) {
      const line = byId.get(item.orderItemId)!;
      const already = Number(line.refundedQuantity ?? 0);
      const total = Number(line.quantity ?? 0);
      const remaining = total - already;

      if (item.quantity <= 0) {
        throw new BadRequestException(
          `Refund quantity for ${line.name} must be greater than zero`,
        );
      }
      if (item.quantity > remaining) {
        throw new BadRequestException(
          `Cannot refund ${item.quantity} of ${line.name} — only ${remaining} of ${total} remain unrefunded`,
        );
      }

      // Snapshotted unit price on the line, not a live lookup — same
      // principle as unitPrice/unitCost themselves (see order_items'
      // own schema comment). From unit_price when unit_price_minor is
      // empty, as it is on many manual and quote orders.
      const unitPriceMinor = lineUnitMinor(line);
      const lineAmount = unitPriceMinor * item.quantity;
      amountMinor += lineAmount;

      refundItemRows.push({
        orderItemId: line.id,
        quantity: item.quantity,
        amountMinor: lineAmount,
      });

      await tx
        .update(orderItems)
        .set({
          refundedQuantity: already + item.quantity,
          refundedAmountMinor:
            Number(line.refundedAmountMinor ?? 0) + lineAmount,
        })
        .where(eq(orderItems.id, line.id))
        .execute();

      // A bundle line puts back the variants picked for it; its own
      // variant is a placeholder that holds no stock.
      const restock = item.restock ?? true;
      if (restock) {
        for (const l of stockLinesOf([{ ...line, quantity: item.quantity }])) {
          restockByVariant.set(
            l.variantId,
            (restockByVariant.get(l.variantId) ?? 0) + l.quantity,
          );
        }
      }
    }

    if (restockByVariant.size > 0) {
      if (!input.restockLocationId) {
        throw new BadRequestException(
          'restockLocationId is required when restocking any item',
        );
      }
      for (const [variantId, qty] of restockByVariant) {
        await this.stock.adjustInventoryInTx(
          tx,
          companyId,
          variantId,
          input.restockLocationId,
          qty,
          0,
        );
        // adjustInventoryInTx only writes inventoryItems — every other
        // caller in this codebase logs to the ledger itself right
        // after, which this had been skipping, leaving a restock with
        // no visible movement row anywhere.
        await this.ledger.logInTx(tx, {
          companyId,
          locationId: input.restockLocationId,
          productVariantId: variantId,
          type: 'return_restock',
          deltaAvailable: qty,
          ref: { refType: 'order', refId: orderId },
          note: `Restocked from refund${input.returnId ? ` (return ${input.returnId})` : ''}`,
          actorUserId: user?.id ?? null,
          ipAddress: ip ?? null,
        });
      }
    }

    const [refund] = await tx
      .insert(refunds)
      .values({
        companyId,
        storeId: order.storeId,
        orderId,
        paymentId: input.paymentId ?? null,
        initiatedByUserId: user?.id ?? null,
        reason: input.reason,
        note: input.note ?? null,
        amountMinor,
        destination: input.destination ?? 'original',
        restockLocationId:
          restockByVariant.size > 0 ? (input.restockLocationId ?? null) : null,
      })
      .returning()
      .execute();

    if (refundItemRows.length > 0) {
      await tx
        .insert(refundItems)
        .values(refundItemRows.map((r) => ({ ...r, refundId: refund.id })))
        .execute();
    }

    // Fully refunded once every line on the order has nothing left to
    // give back — re-fetch the lines fresh rather than trust the
    // in-memory copy, since only a subset of the order's lines may have
    // been touched by this refund.
    const allLines = await tx
      .select({
        quantity: orderItems.quantity,
        refundedQuantity: orderItems.refundedQuantity,
      })
      .from(orderItems)
      .where(
        and(
          eq(orderItems.companyId, companyId),
          eq(orderItems.orderId, orderId),
        ),
      )
      .execute();

    const fullyRefunded = allLines.every(
      (l) => Number(l.refundedQuantity ?? 0) >= Number(l.quantity ?? 0),
    );

    const newStatus = fullyRefunded ? 'refunded' : 'partially_refunded';

    const [updatedOrder] = await tx
      .update(orders)
      .set({ status: newStatus, updatedAt: new Date() })
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .returning()
      .execute();

    await tx.insert(orderEvents).values({
      companyId,
      orderId,
      type: fullyRefunded ? 'refunded' : 'partially_refunded',
      fromStatus: order.status,
      toStatus: newStatus,
      actorUserId: user?.id ?? null,
      ipAddress: ip ?? null,
      message: `${
        input.destination === 'store_credit'
          ? `₦${(amountMinor / 100).toLocaleString('en-NG')} kept as store credit`
          : `Refund of ₦${(amountMinor / 100).toLocaleString('en-NG')} recorded`
      }${input.note ? `: ${input.note}` : ''} — reason: ${input.reason}${
        input.returnId ? ` (return ${input.returnId})` : ''
      }`,
      meta: {
        refundId: refund.id,
        amountMinor,
        destination: input.destination ?? 'original',
        items: refundItemRows,
        returnId: input.returnId ?? null,
      },
    });

    // The order's invoice is never edited: a credit note against it
    // records what came back and how it was settled.
    const creditNote =
      !input.skipCreditNote && this.creditNotes
        ? await this.creditNotes.issueForOrderInTx(tx as any, {
            companyId,
            orderId,
            lines: refundItemRows.map((r) => ({
              orderItemId: r.orderItemId,
              quantity: r.quantity,
            })),
            reason: input.reason,
            settlement:
              input.destination === 'store_credit' ? 'store_credit' : 'refund',
            refundId: refund.id,
            returnId: input.returnId ?? null,
            userId: user?.id ?? null,
          })
        : null;

    return { refund, order: updatedOrder, creditNote };
  }

  /**
   * A flat-amount refund with no order lines attached — for something
   * that isn't "an item came back," such as the price difference on an
   * exchange (see ReturnsService.processReturn, Phase 3). Unlike
   * createRefundInTx, this never touches order_items or the order's own
   * status: the order's real disposition (returned/exchanged) is already
   * handled by whatever called this, and a price adjustment shouldn't
   * independently flip it to 'refunded'.
   */
  async createStandaloneRefundInTx(
    tx: TxOrDb,
    companyId: string,
    orderId: string,
    input: {
      amountMinor: number;
      reason: string;
      note?: string;
      paymentId?: string;
      returnId?: string;
      /** No credit note: the caller's covers it (an exchange's remainder). */
      skipCreditNote?: boolean;
    },
    user?: User,
    ip?: string,
  ) {
    if (input.amountMinor <= 0) {
      throw new BadRequestException('amountMinor must be greater than zero');
    }

    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .execute();

    if (!order) throw new NotFoundException('Order not found');

    const [refund] = await tx
      .insert(refunds)
      .values({
        companyId,
        storeId: order.storeId,
        orderId,
        paymentId: input.paymentId ?? null,
        initiatedByUserId: user?.id ?? null,
        reason: input.reason,
        note: input.note ?? null,
        amountMinor: input.amountMinor,
      })
      .returning()
      .execute();

    await tx.insert(orderEvents).values({
      companyId,
      orderId,
      type: 'refunded',
      actorUserId: user?.id ?? null,
      ipAddress: ip ?? null,
      message: `Refund of ₦${(input.amountMinor / 100).toLocaleString('en-NG')} recorded${
        input.note ? `: ${input.note}` : ''
      } — reason: ${input.reason}${
        input.returnId ? ` (return ${input.returnId})` : ''
      }`,
      meta: {
        refundId: refund.id,
        amountMinor: input.amountMinor,
        returnId: input.returnId ?? null,
        standalone: true,
      },
    });

    const creditNote =
      !input.skipCreditNote && this.creditNotes
        ? await this.creditNotes.issueForOrderInTx(tx as any, {
            companyId,
            orderId,
            amountMinor: input.amountMinor,
            reason: input.reason,
            settlement: 'refund',
            refundId: refund.id,
            returnId: input.returnId ?? null,
            userId: user?.id ?? null,
          })
        : null;

    return { refund, order, creditNote };
  }

  /** Post-commit notification + audit log — shared by createRefund and
   * ReturnsService.processReturn, called once after their transaction
   * (which may cover more than just the refund) has committed. */
  async afterRefund(
    result: {
      refund: typeof refunds.$inferSelect;
      order: typeof orders.$inferSelect;
    },
    orderId: string,
    user?: User,
    ip?: string,
  ) {
    await this.cache.bumpCompanyVersion(result.order.companyId);

    // Refunded in full: a delivery still to be made is called off.
    this.events?.emit('order.changed', {
      companyId: result.order.companyId,
      orderId,
      actorId: user?.id ?? null,
    });

    const toCredit = result.refund.destination === 'store_credit';
    this.notifications
      .create({
        companyId: result.order.companyId,
        storeId: result.order.storeId,
        type: 'order_cancelled',
        title: toCredit ? 'Store credit issued' : 'Refund recorded',
        body: `Order #${(result.order as any).orderNumber ?? orderId} — ₦${(result.refund.amountMinor / 100).toLocaleString('en-NG')} ${toCredit ? 'kept as store credit' : 'refunded'}`,
        data: {
          orderId,
          orderNumber: (result.order as any).orderNumber ?? null,
          refundId: result.refund.id,
          status: result.order.status,
        },
        channel: 'both',
      })
      .catch(console.error);

    if (user) {
      await this.audit.logAction({
        action: 'create',
        entity: 'refund',
        entityId: result.refund.id,
        userId: user.id,
        companyId: result.order.companyId,
        ipAddress: ip,
        details: `Refunded order #${(result.order as any).orderNumber ?? orderId} — ₦${(result.refund.amountMinor / 100).toLocaleString('en-NG')}`,
        changes: {
          orderId,
          amountMinor: result.refund.amountMinor,
          reason: result.refund.reason,
          orderStatus: result.order.status,
        },
      });
    }
  }

  async listRefundsForOrder(companyId: string, orderId: string) {
    const rows = await this.db
      .select()
      .from(refunds)
      .where(
        and(eq(refunds.companyId, companyId), eq(refunds.orderId, orderId)),
      )
      .execute();

    if (rows.length === 0) return [];

    const items = await this.db
      .select()
      .from(refundItems)
      .where(
        inArray(
          refundItems.refundId,
          rows.map((r) => r.id),
        ),
      )
      .execute();

    const itemsByRefund = new Map<string, typeof items>();
    for (const item of items) {
      const list = itemsByRefund.get(item.refundId) ?? [];
      list.push(item);
      itemsByRefund.set(item.refundId, list);
    }

    return rows.map((r) => ({
      ...r,
      items: itemsByRefund.get(r.id) ?? [],
    }));
  }
}
