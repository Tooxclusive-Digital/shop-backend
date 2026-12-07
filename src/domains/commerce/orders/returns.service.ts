import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  exchangeItems,
  orderEvents,
  orderItems,
  orders,
  returnItems,
  returns,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { NotificationsService } from 'src/domains/notification/in-app/notifications.service';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import { User } from 'src/domains/iam/types/user.type';
import { RefundsService } from './refunds.service';
import { ManualOrdersService } from './manual-orders.service';
import { InventoryStockService } from '../inventory/services/inventory-stock.service';
import { InventoryLedgerService } from '../inventory/services/inventory-ledger.service';
import { StoreCreditService } from 'src/domains/customers/store-credit/store-credit.service';
import { stockLinesOf } from 'src/domains/catalog/utils/bundle-selections';
import { lineUnitMinor } from './order-line-money';

// Local convention, matching manual-orders.service.ts and
// refunds.service.ts — Drizzle's transaction callback type isn't
// exported centrally.
type TxOrDb = db;

type RequestReturnLine = {
  orderItemId: string;
  quantity: number;
  reason?: string;
};

type ProcessReturnLine = {
  returnItemId: string;
  disposition: 'restocked' | 'missing' | 'discarded' | 'other';
  /** Required when disposition = 'restocked'. */
  restockLocationId?: string;
  /** 'store_credit' settles the line like a refund, but its value goes on
   * the customer's store credit instead of back to them. */
  resolution: 'refund' | 'exchange' | 'store_credit' | 'none';
  /** Required when resolution = 'exchange' — what the customer gets
   * instead. */
  exchange?: { variantId: string; quantity: number };
};

/**
 * The two-step Return object (Phase 2 of docs/pos-gaps/refund-plan.md):
 * requestReturn() logs what's coming back, processReturn() decides what
 * actually happens to it (disposition + resolution) once it's been
 * inspected — refund (RefundsService), exchange (Phase 3, below), or no
 * financial outcome.
 *
 * Exchange resolution (Phase 3) creates a genuinely new order via
 * ManualOrdersService.createManualOrder rather than a sub-order on the
 * original — this codebase has no FulfillmentOrder/hold-state
 * abstraction to attach an exchange to the same order the way Shopify
 * does (see the plan's "What Shopify has that we don't" table).
 */
@Injectable()
export class ReturnsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly cache: CacheService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditLogService,
    private readonly refundsService: RefundsService,
    private readonly manualOrdersService: ManualOrdersService,
    private readonly stock: InventoryStockService,
    private readonly ledger: InventoryLedgerService,
    private readonly storeCredit: StoreCreditService,
  ) {}

  // ─────────────────────────────────────────────
  // Step 1 — log what's coming back
  // ─────────────────────────────────────────────
  async requestReturn(
    companyId: string,
    orderId: string,
    input: { items: RequestReturnLine[]; reason?: string; note?: string },
    user?: User,
    ip?: string,
  ) {
    if (!input.items?.length) {
      throw new BadRequestException('A return needs at least one item');
    }

    const result = await this.db.transaction(async (tx) => {
      const [order] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .for('update')
        .execute();

      if (!order) throw new NotFoundException('Order not found');

      // Same boundary as RefundsService.createRefundInTx — a return only
      // makes sense once the order has actually been fulfilled.
      if (!['fulfilled', 'partially_refunded'].includes(order.status)) {
        throw new BadRequestException(
          `Cannot return items from an order with status: ${order.status}`,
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

      for (const item of input.items) {
        if (!byId.has(item.orderItemId)) {
          throw new BadRequestException(
            `Order item ${item.orderItemId} does not belong to this order`,
          );
        }
      }

      const [ret] = await tx
        .insert(returns)
        .values({
          companyId,
          storeId: order.storeId,
          orderId,
          status: 'requested',
          requestedByUserId: user?.id ?? null,
          reason: input.reason ?? null,
          note: input.note ?? null,
        })
        .returning()
        .execute();

      const returnItemRows: {
        returnId: string;
        orderItemId: string;
        quantity: number;
        reason: string | null;
      }[] = [];

      for (const item of input.items) {
        const line = byId.get(item.orderItemId)!;
        // returnedQuantity, not refundedQuantity — a unit already
        // claimed by an open return can't be claimed by another one,
        // whether or not it's ultimately refunded.
        const alreadyReturned = Number(line.returnedQuantity ?? 0);
        const total = Number(line.quantity ?? 0);
        const remaining = total - alreadyReturned;

        if (item.quantity <= 0) {
          throw new BadRequestException(
            `Return quantity for ${line.name} must be greater than zero`,
          );
        }
        if (item.quantity > remaining) {
          throw new BadRequestException(
            `Cannot return ${item.quantity} of ${line.name} — only ${remaining} of ${total} remain unreturned`,
          );
        }

        returnItemRows.push({
          returnId: ret.id,
          orderItemId: line.id,
          quantity: item.quantity,
          reason: item.reason ?? null,
        });

        await tx
          .update(orderItems)
          .set({ returnedQuantity: alreadyReturned + item.quantity })
          .where(eq(orderItems.id, line.id))
          .execute();
      }

      const insertedItems = await tx
        .insert(returnItems)
        .values(returnItemRows)
        .returning()
        .execute();

      await tx.insert(orderEvents).values({
        companyId,
        orderId,
        type: 'return_requested',
        fromStatus: order.status,
        toStatus: order.status, // a return request doesn't move the order's own status
        actorUserId: user?.id ?? null,
        ipAddress: ip ?? null,
        message: `Return requested — ${returnItemRows.length} line(s)${
          input.reason ? `: ${input.reason}` : ''
        }`,
        meta: { returnId: ret.id, items: returnItemRows },
      });

      return { return: ret, items: insertedItems };
    });

    if (user) {
      await this.audit.logAction({
        action: 'create',
        entity: 'return',
        entityId: result.return.id,
        userId: user.id,
        companyId,
        ipAddress: ip,
        details: `Requested return on order ${orderId} — ${result.items.length} line(s)`,
        changes: { orderId, reason: result.return.reason },
      });
    }

    return result;
  }

  // ─────────────────────────────────────────────
  // Step 2 — decide what happens to each line
  // ─────────────────────────────────────────────
  async processReturn(
    companyId: string,
    returnId: string,
    input: { items: ProcessReturnLine[] },
    user?: User,
    ip?: string,
  ) {
    if (!input.items?.length) {
      throw new BadRequestException(
        'Processing a return needs a disposition for at least one item',
      );
    }

    // Emailed to the customer once the return is saved.
    const creditEntryIds: string[] = [];
    const refundResult = await this.db.transaction(async (tx) => {
      const [ret] = await tx
        .select()
        .from(returns)
        .where(and(eq(returns.companyId, companyId), eq(returns.id, returnId)))
        .for('update')
        .execute();

      if (!ret) throw new NotFoundException('Return not found');

      if (!['requested', 'open'].includes(ret.status)) {
        throw new BadRequestException(
          `Cannot process a return with status: ${ret.status}`,
        );
      }

      const returnItemIds = input.items.map((i) => i.returnItemId);
      const lines = await tx
        .select()
        .from(returnItems)
        .where(
          and(
            eq(returnItems.returnId, returnId),
            inArray(returnItems.id, returnItemIds),
          ),
        )
        .for('update')
        .execute();

      const byId = new Map(lines.map((l) => [l.id, l]));

      for (const item of input.items) {
        if (!byId.has(item.returnItemId)) {
          throw new BadRequestException(
            `Return item ${item.returnItemId} does not belong to this return`,
          );
        }
        if (item.disposition === 'restocked' && !item.restockLocationId) {
          throw new BadRequestException(
            'restockLocationId is required when disposition is "restocked"',
          );
        }
        if (item.resolution === 'exchange' && !item.exchange) {
          throw new BadRequestException(
            'exchange.variantId and exchange.quantity are required when resolution is "exchange"',
          );
        }
      }

      // Refund-resolution lines, grouped by restock location so each
      // group becomes one RefundsService.createRefundInTx call —
      // createRefundInTx takes a single restockLocationId per call, and
      // different lines on the same return can restock to different
      // locations.
      const refundGroups = new Map<
        string, // "<destination>|<restockLocationId or empty for no restock>"
        { orderItemId: string; quantity: number; restock: boolean }[]
      >();

      // Store credit goes to the order's customer, so there must be one.
      let creditCustomerId: string | null = null;
      if (input.items.some((i) => i.resolution === 'store_credit')) {
        const [ord] = await tx
          .select({ customerId: orders.customerId })
          .from(orders)
          .where(
            and(eq(orders.companyId, companyId), eq(orders.id, ret.orderId)),
          )
          .execute();
        creditCustomerId = ord?.customerId ?? null;
        if (!creditCustomerId) {
          throw new BadRequestException(
            'Add a customer to this order before keeping a return as store credit.',
          );
        }
      }

      // Exchange-resolution lines — restocking the returned item is
      // independent of resolution (disposition alone decides it), but
      // only these lines feed the new order created below.
      const exchangeLines: {
        returnItemId: string;
        orderItemId: string;
        returnedQuantity: number;
        variantId: string;
        exchangeQuantity: number;
      }[] = [];

      for (const item of input.items) {
        const line = byId.get(item.returnItemId)!;

        await tx
          .update(returnItems)
          .set({
            disposition: item.disposition,
            restockLocationId: item.restockLocationId ?? null,
            resolution: item.resolution,
          })
          .where(eq(returnItems.id, line.id))
          .execute();

        // Restocking is about the item that came back, not what it
        // resolves to — an exchanged item that's actually resellable
        // still needs to go back on the shelf.
        const restock = item.disposition === 'restocked';

        if (
          item.resolution === 'refund' ||
          item.resolution === 'store_credit'
        ) {
          const destination =
            item.resolution === 'store_credit' ? 'store_credit' : 'original';
          const key = `${destination}|${restock ? item.restockLocationId! : ''}`;
          const group = refundGroups.get(key) ?? [];
          group.push({
            orderItemId: line.orderItemId,
            quantity: line.quantity,
            restock,
          });
          refundGroups.set(key, group);
        } else if (item.resolution === 'exchange') {
          // Restocking (if any) for an exchange-resolution line happens
          // in the dedicated loop below, not through createRefundInTx —
          // that always pairs a restock with a refund on the same line,
          // which an exchange must not do (the customer gets a
          // replacement, not their money back for this item).
          exchangeLines.push({
            returnItemId: line.id,
            orderItemId: line.orderItemId,
            returnedQuantity: line.quantity,
            variantId: item.exchange!.variantId,
            exchangeQuantity: item.exchange!.quantity,
          });
        }
      }

      let combinedRefund: {
        refund: Awaited<
          ReturnType<RefundsService['createRefundInTx']>
        >['refund'];
        order: Awaited<ReturnType<RefundsService['createRefundInTx']>>['order'];
      } | null = null;
      let totalRefundedMinor = 0;

      for (const [groupKey, items] of refundGroups) {
        if (items.length === 0) continue; // defensive — every group here holds only refund-resolution lines
        const [destination, restockLocationId] = groupKey.split('|') as [
          'original' | 'store_credit',
          string,
        ];
        const refundRun = await this.refundsService.createRefundInTx(
          tx,
          companyId,
          ret.orderId,
          {
            items: items.map((i) => ({
              orderItemId: i.orderItemId,
              quantity: i.quantity,
              restock: i.restock,
            })),
            reason: ret.reason ?? 'Return',
            note: ret.note ?? undefined,
            restockLocationId: restockLocationId || undefined,
            returnId: ret.id,
            destination,
          },
          user,
          ip,
        );
        combinedRefund = refundRun;
        totalRefundedMinor += refundRun.refund.amountMinor;

        if (
          destination === 'store_credit' &&
          refundRun.refund.amountMinor > 0
        ) {
          const issued = await this.storeCredit.issueInTx(tx, {
            companyId,
            customerId: creditCustomerId!,
            amountMinor: refundRun.refund.amountMinor,
            kind: 'return',
            currency: refundRun.order.currency,
            orderId: ret.orderId,
            returnId: ret.id,
            note: ret.reason ?? 'Return',
            createdByUserId: user?.id ?? null,
          });
          creditEntryIds.push(issued.entry.id);
        }

        // Record this line's share of the refund back on return_items,
        // matching the plan's refundAmountMinor column — best-effort
        // per-line split by unit price, since createRefundInTx computes
        // its own total but doesn't hand back a per-line breakdown.
        for (const i of items) {
          const [orderItem] = await tx
            .select({
              unitPriceMinor: orderItems.unitPriceMinor,
              unitPrice: orderItems.unitPrice,
            })
            .from(orderItems)
            .where(eq(orderItems.id, i.orderItemId))
            .execute();
          const lineAmount = lineUnitMinor(orderItem ?? {}) * i.quantity;
          await tx
            .update(returnItems)
            .set({ refundAmountMinor: lineAmount })
            .where(
              and(
                eq(returnItems.returnId, returnId),
                eq(returnItems.orderItemId, i.orderItemId),
              ),
            )
            .execute();
        }
      }

      // Restock exchange lines directly — they didn't go through
      // createRefundInTx above (that always pairs a restock with a
      // refund on the original line, which an exchange must not do:
      // the customer gets a replacement, not their money back for this
      // item).
      for (const item of input.items) {
        if (item.resolution !== 'exchange') continue;
        if (item.disposition !== 'restocked' || !item.restockLocationId)
          continue;
        const line = byId.get(item.returnItemId)!;
        if (!line.orderItemId) continue;
        const [orderItem] = await tx
          .select({
            variantId: orderItems.variantId,
            metadata: orderItems.metadata,
          })
          .from(orderItems)
          .where(eq(orderItems.id, line.orderItemId))
          .execute();
        if (!orderItem) continue;
        // A bundle line puts back the variants picked for it.
        for (const l of stockLinesOf([
          { ...orderItem, quantity: line.quantity },
        ])) {
          await this.stock.adjustInventoryInTx(
            tx,
            companyId,
            l.variantId,
            item.restockLocationId,
            l.quantity,
            0,
          );
          // adjustInventoryInTx only writes inventoryItems — every ledger
          // caller elsewhere logs the movement itself right after, which
          // this was skipping (same gap fixed in RefundsService).
          await this.ledger.logInTx(tx, {
            companyId,
            locationId: item.restockLocationId,
            productVariantId: l.variantId,
            type: 'return_restock',
            deltaAvailable: l.quantity,
            ref: { refType: 'order', refId: ret.orderId },
            note: `Restocked from exchange (return ${ret.id})`,
            actorUserId: user?.id ?? null,
            ipAddress: ip ?? null,
          });
        }
      }

      let exchangeOrder: typeof orders.$inferSelect | null = null;
      let exchangeDifferenceMinor = 0;

      if (exchangeLines.length > 0) {
        // Written before the replacement order exists — exchangeOrderId
        // stays null until createExchangeOrderInTx fills it in below,
        // recording intent even if order creation somehow fails partway.
        await tx
          .insert(exchangeItems)
          .values(
            exchangeLines.map((l) => ({
              returnItemId: l.returnItemId,
              variantId: l.variantId,
              quantity: l.exchangeQuantity,
            })),
          )
          .execute();

        exchangeOrder = await this.createExchangeOrderInTx(
          tx,
          companyId,
          ret,
          exchangeLines,
          user,
          ip,
        );

        // Positive: customer owes more (new order's own pending_payment
        // status already asks for this — nothing further to do here).
        // Negative: the exchange is cheaper than what was given up, so
        // the difference goes back as a standalone refund.
        const returnedValueMinor = await this.sumOrderItemsValueMinor(
          tx,
          companyId,
          exchangeLines.map((l) => ({
            orderItemId: l.orderItemId,
            quantity: l.returnedQuantity,
          })),
        );
        exchangeDifferenceMinor =
          Number(exchangeOrder.totalMinor ?? 0) - returnedValueMinor;

        if (exchangeDifferenceMinor < 0) {
          const standaloneRefund =
            await this.refundsService.createStandaloneRefundInTx(
              tx,
              companyId,
              ret.orderId,
              {
                amountMinor: Math.abs(exchangeDifferenceMinor),
                reason: 'Exchange price adjustment',
                note: `Exchange order ${exchangeOrder.orderNumber} costs less than the returned item(s)`,
                returnId: ret.id,
              },
              user,
              ip,
            );
          combinedRefund = standaloneRefund;
          totalRefundedMinor += standaloneRefund.refund.amountMinor;
        }
      }

      const now = new Date();
      const [updatedReturn] = await tx
        .update(returns)
        .set({
          status: 'closed',
          processedByUserId: user?.id ?? null,
          processedAt: now,
          updatedAt: now,
        })
        .where(and(eq(returns.companyId, companyId), eq(returns.id, returnId)))
        .returning()
        .execute();

      // "0 minor units refunded" was showing up on every processed
      // return, including ones where every line resolved to 'none' or
      // an even-priced exchange — this mentions the refund only when
      // one actually happened, and in naira, not the raw minor-unit
      // count.
      await tx.insert(orderEvents).values({
        companyId,
        orderId: ret.orderId,
        type: 'return_processed',
        actorUserId: user?.id ?? null,
        ipAddress: ip ?? null,
        message: `Return processed — ${input.items.length} line(s)${
          totalRefundedMinor > 0
            ? `, ₦${(totalRefundedMinor / 100).toLocaleString('en-NG')} refunded`
            : ''
        }${
          exchangeOrder
            ? `, exchange order ${exchangeOrder.orderNumber} created`
            : ''
        }`,
        meta: {
          returnId: ret.id,
          totalRefundedMinor,
          exchangeOrderId: exchangeOrder?.id ?? null,
        },
      });

      return {
        return: updatedReturn,
        refund: combinedRefund,
        exchangeOrder,
      };
    });

    // Only send the "Refund recorded" notification when an actual
    // amount moved — a refund row can exist with amountMinor === 0
    // (e.g. every 'refund'-resolution line happened to be a free
    // item), and that should never read as "₦0 refunded". Everything
    // else about processing this return (restock, status, exchange
    // order) already happened regardless; this only gates the refund-
    // specific notification.
    const actualRefundMinor = refundResult.refund?.refund.amountMinor ?? 0;

    for (const id of creditEntryIds) {
      void this.storeCredit.notifyIssued(companyId, id);
    }

    if (actualRefundMinor > 0) {
      await this.refundsService.afterRefund(
        refundResult.refund!,
        refundResult.refund!.order.id,
        user,
        ip,
      );
    } else {
      // No money actually moved (every line was 'none', or an
      // exchange with no price difference) — still confirm the action
      // itself happened, so processing a return never goes silent.
      await this.cache.bumpCompanyVersion(companyId);

      const [originalOrder] = await this.db
        .select({ orderNumber: orders.orderNumber })
        .from(orders)
        .where(
          and(
            eq(orders.companyId, companyId),
            eq(orders.id, refundResult.return.orderId),
          ),
        )
        .execute();

      this.notifications
        .create({
          companyId,
          storeId: refundResult.return.storeId,
          type: 'order_cancelled',
          title: 'Return processed',
          body: `Order #${originalOrder?.orderNumber ?? refundResult.return.orderId} — ${input.items.length} line(s) processed${
            refundResult.exchangeOrder
              ? `, exchange order ${refundResult.exchangeOrder.orderNumber} created`
              : ''
          }`,
          data: {
            orderId: refundResult.return.orderId,
            returnId: refundResult.return.id,
            exchangeOrderId: refundResult.exchangeOrder?.id ?? null,
          },
          channel: 'both',
        })
        .catch(console.error);
    }

    if (user) {
      await this.audit.logAction({
        action: 'update',
        entity: 'return',
        entityId: refundResult.return.id,
        userId: user.id,
        companyId,
        ipAddress: ip,
        details: `Processed return ${refundResult.return.id}${
          refundResult.exchangeOrder
            ? ` — exchange order ${refundResult.exchangeOrder.orderNumber} created`
            : ''
        }`,
        changes: {
          status: refundResult.return.status,
          exchangeOrderId: refundResult.exchangeOrder?.id ?? null,
        },
      });
    }

    return refundResult;
  }

  /**
   * Creates the replacement order for every exchange-resolution line on
   * a return, in one order (not one per line) — a customer exchanging
   * two different items in the same visit gets one new order to pay any
   * difference on, not two.
   */
  private async createExchangeOrderInTx(
    tx: TxOrDb,
    companyId: string,
    ret: typeof returns.$inferSelect,
    exchangeLines: {
      returnItemId: string;
      orderItemId: string;
      returnedQuantity: number;
      variantId: string;
      exchangeQuantity: number;
    }[],
    user?: User,
    ip?: string,
  ) {
    const [originalOrder] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.companyId, companyId), eq(orders.id, ret.orderId)))
      .execute();

    if (!originalOrder) throw new NotFoundException('Original order not found');

    const created = await this.manualOrdersService.createManualOrder(
      companyId,
      {
        storeId: ret.storeId,
        customerId: originalOrder.customerId ?? null,
        currency: originalOrder.currency,
        sourceType: 'manual',
        originInventoryLocationId:
          originalOrder.originInventoryLocationId ?? undefined,
        shippingAddress: originalOrder.shippingAddress ?? null,
        billingAddress: originalOrder.billingAddress ?? null,
      },
      user,
      ip,
      { tx },
    );

    for (const line of exchangeLines) {
      await this.manualOrdersService.addItem(
        companyId,
        {
          orderId: created.id,
          variantId: line.variantId,
          quantity: line.exchangeQuantity,
        },
        false,
        user,
        ip,
        { tx },
      );
    }

    const [submitted] = await tx
      .update(orders)
      .set({ originatingReturnId: ret.id })
      .where(and(eq(orders.companyId, companyId), eq(orders.id, created.id)))
      .returning()
      .execute();

    await this.manualOrdersService.submitForPayment(
      companyId,
      created.id,
      user,
      ip,
      { tx },
    );

    const [final] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.companyId, companyId), eq(orders.id, created.id)))
      .execute();

    // The exchange_items rows themselves were already inserted by
    // processReturn before this ran (recording intent even if order
    // creation fails partway) — this fills in the id now that it exists.
    await tx
      .update(exchangeItems)
      .set({ exchangeOrderId: created.id })
      .where(
        inArray(
          exchangeItems.returnItemId,
          exchangeLines.map((l) => l.returnItemId),
        ),
      )
      .execute();

    return final ?? submitted;
  }

  /** Sum of unitPriceMinor × quantity for a set of order lines — used
   * to compare what an exchange order costs against the value of what
   * was given up. */
  private async sumOrderItemsValueMinor(
    tx: TxOrDb,
    companyId: string,
    lines: { orderItemId: string; quantity: number }[],
  ) {
    if (lines.length === 0) return 0;
    const rows = await tx
      .select({
        id: orderItems.id,
        unitPriceMinor: orderItems.unitPriceMinor,
        unitPrice: orderItems.unitPrice,
      })
      .from(orderItems)
      .where(
        and(
          eq(orderItems.companyId, companyId),
          inArray(
            orderItems.id,
            lines.map((l) => l.orderItemId),
          ),
        ),
      )
      .execute();
    const priceById = new Map(rows.map((r) => [r.id, lineUnitMinor(r)]));
    return lines.reduce(
      (sum, l) => sum + (priceById.get(l.orderItemId) ?? 0) * l.quantity,
      0,
    );
  }

  // ─────────────────────────────────────────────
  // Reads
  // ─────────────────────────────────────────────
  async getReturn(companyId: string, returnId: string) {
    const [ret] = await this.db
      .select()
      .from(returns)
      .where(and(eq(returns.companyId, companyId), eq(returns.id, returnId)))
      .execute();

    if (!ret) throw new NotFoundException('Return not found');

    const items = await this.db
      .select()
      .from(returnItems)
      .where(eq(returnItems.returnId, returnId))
      .execute();

    return { ...ret, items };
  }

  async listReturnsForOrder(companyId: string, orderId: string) {
    const rows = await this.db
      .select()
      .from(returns)
      .where(
        and(eq(returns.companyId, companyId), eq(returns.orderId, orderId)),
      )
      .execute();

    if (rows.length === 0) return [];

    const items = await this.db
      .select()
      .from(returnItems)
      .where(
        inArray(
          returnItems.returnId,
          rows.map((r) => r.id),
        ),
      )
      .execute();

    const itemsByReturn = new Map<string, typeof items>();
    for (const item of items) {
      const list = itemsByReturn.get(item.returnId) ?? [];
      list.push(item);
      itemsByReturn.set(item.returnId, list);
    }

    return rows.map((r) => ({ ...r, items: itemsByReturn.get(r.id) ?? [] }));
  }

  // ─────────────────────────────────────────────
  // Decline / cancel — release the claimed quantity
  // ─────────────────────────────────────────────
  async declineReturn(
    companyId: string,
    returnId: string,
    user?: User,
    ip?: string,
    note?: string,
  ) {
    return this.closeWithoutResolution(
      companyId,
      returnId,
      'declined',
      user,
      ip,
      note,
    );
  }

  async cancelReturn(
    companyId: string,
    returnId: string,
    user?: User,
    ip?: string,
    note?: string,
  ) {
    return this.closeWithoutResolution(
      companyId,
      returnId,
      'cancelled',
      user,
      ip,
      note,
    );
  }

  private async closeWithoutResolution(
    companyId: string,
    returnId: string,
    status: 'declined' | 'cancelled',
    user?: User,
    ip?: string,
    note?: string,
  ) {
    const result = await this.db.transaction(async (tx) => {
      const [ret] = await tx
        .select()
        .from(returns)
        .where(and(eq(returns.companyId, companyId), eq(returns.id, returnId)))
        .for('update')
        .execute();

      if (!ret) throw new NotFoundException('Return not found');

      if (!['requested', 'open'].includes(ret.status)) {
        throw new BadRequestException(
          `Cannot ${status === 'declined' ? 'decline' : 'cancel'} a return with status: ${ret.status}`,
        );
      }

      const items = await tx
        .select()
        .from(returnItems)
        .where(eq(returnItems.returnId, returnId))
        .execute();

      // Release the quantity these lines claimed on requestReturn — a
      // declined/cancelled return must not permanently block those
      // units from ever being returned again. Read-then-write per line
      // (not a single UPDATE ... SET returned_quantity = returned_quantity
      // - x) since each line can claim a different quantity.
      for (const item of items) {
        const [line] = await tx
          .select({ returnedQuantity: orderItems.returnedQuantity })
          .from(orderItems)
          .where(eq(orderItems.id, item.orderItemId))
          .execute();
        await tx
          .update(orderItems)
          .set({
            returnedQuantity: Math.max(
              0,
              Number(line?.returnedQuantity ?? 0) - item.quantity,
            ),
          })
          .where(eq(orderItems.id, item.orderItemId))
          .execute();
      }

      const now = new Date();
      const [updated] = await tx
        .update(returns)
        .set({ status, note: note ?? ret.note, updatedAt: now })
        .where(and(eq(returns.companyId, companyId), eq(returns.id, returnId)))
        .returning()
        .execute();

      await tx.insert(orderEvents).values({
        companyId,
        orderId: ret.orderId,
        type: status === 'declined' ? 'return_declined' : 'return_cancelled',
        actorUserId: user?.id ?? null,
        ipAddress: ip ?? null,
        message: `Return ${status}${note ? `: ${note}` : ''}`,
        meta: { returnId: ret.id },
      });

      return updated;
    });

    if (user) {
      await this.audit.logAction({
        action: 'update',
        entity: 'return',
        entityId: result.id,
        userId: user.id,
        companyId,
        ipAddress: ip,
        details: `Return ${status}`,
        changes: { status },
      });
    }

    return result;
  }
}
