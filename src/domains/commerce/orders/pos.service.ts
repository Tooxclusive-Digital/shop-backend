// src/domains/pos/pos.service.ts
import {
  BadRequestException,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
import { DomainEvents } from 'src/infrastructure/events/domain-events';
import { and, asc, desc, eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import {
  bankAccounts,
  customers,
  orderEvents,
  orders,
  taxes,
  payments,
  paymentReceipts,
  invoices,
  inventoryItems,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { InvoiceService } from 'src/domains/finance/invoice/invoice.service';
import { NotificationsService } from 'src/domains/notification/in-app/notifications.service';
import { User } from 'src/domains/iam/types/user.type';
import { ManualOrdersService } from './manual-orders.service';
import { OrdersService } from './orders.service';
import { PaymentService } from 'src/domains/finance/payment/services/payment.service';
import { sql } from 'drizzle-orm/sql/sql';
import {
  InventoryStockService,
  sumQtyByVariant,
} from '../inventory/services/inventory-stock.service';
import { InventoryLedgerService } from '../inventory/services/inventory-ledger.service';
import { POSCheckoutInput } from './input/pos-checkout.type';
import { LoyaltyService } from 'src/domains/loyalty/loyalty.service';
import { paymentMethodInSentence } from 'src/domains/finance/payment/payment-method-label';
import { cashTenderedMeta } from 'src/domains/finance/payment/sale-receipt.format';

type DaySummaryRow = { method: string; amount_minor: unknown; count: unknown };

/** The three ways a till takes money, always listed in this order so the
 * card doesn't reshuffle as the day goes on. Anything else (e.g. an invoice
 * for a payment-first sale paid online) is appended after. */
const POS_SUMMARY_METHODS = ['cash', 'pos', 'bank_transfer'];

export function buildPosDaySummary(
  taken: DaySummaryRow[],
  refunded: DaySummaryRow[],
  from: Date,
  to: Date,
) {
  const byMethod = new Map<
    string,
    {
      takenMinor: number;
      salesCount: number;
      refundedMinor: number;
      refundsCount: number;
    }
  >();
  const entry = (method: string) => {
    let e = byMethod.get(method);
    if (!e) {
      e = { takenMinor: 0, salesCount: 0, refundedMinor: 0, refundsCount: 0 };
      byMethod.set(method, e);
    }
    return e;
  };

  POS_SUMMARY_METHODS.forEach(entry);
  // bigint columns arrive as strings from the pg driver.
  for (const r of taken) {
    const e = entry(r.method);
    e.takenMinor += Number(r.amount_minor ?? 0);
    e.salesCount += Number(r.count ?? 0);
  }
  for (const r of refunded) {
    const e = entry(r.method);
    e.refundedMinor += Number(r.amount_minor ?? 0);
    e.refundsCount += Number(r.count ?? 0);
  }

  const methods = [...byMethod.entries()].map(([method, e]) => ({
    method,
    ...e,
    netMinor: e.takenMinor - e.refundedMinor,
  }));

  const totals = methods.reduce(
    (t, m) => ({
      takenMinor: t.takenMinor + m.takenMinor,
      salesCount: t.salesCount + m.salesCount,
      refundedMinor: t.refundedMinor + m.refundedMinor,
      refundsCount: t.refundsCount + m.refundsCount,
      netMinor: t.netMinor + m.netMinor,
    }),
    {
      takenMinor: 0,
      salesCount: 0,
      refundedMinor: 0,
      refundsCount: 0,
      netMinor: 0,
    },
  );

  return { from: from.toISOString(), to: to.toISOString(), methods, totals };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * A till payment's meta: where it was taken and, for cash, what was handed
 * over and the change given, which the sale receipt prints.
 */
function tillPaymentMeta(
  dto: POSCheckoutInput,
  method: string,
  amountMajor: number,
) {
  return {
    channel: 'pos',
    paymentMethod: dto.paymentMethod,
    ...(cashTenderedMeta(method, amountMajor, dto.cashTendered) ?? {}),
  };
}

@Injectable()
export class POSService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DbType,
    private readonly cache: CacheService,
    private readonly manualOrders: ManualOrdersService,
    private readonly orders_: OrdersService,
    private readonly invoiceService: InvoiceService,
    private readonly paymentService: PaymentService,
    private readonly notifications: NotificationsService,
    private readonly stock: InventoryStockService, // ← add
    private readonly loyalty: LoyaltyService,
    private readonly ledger: InventoryLedgerService,
    @Optional() private readonly events?: DomainEvents,
  ) {}

  async checkout(companyId: string, dto: POSCheckoutInput, actor: User) {
    const currency = dto.currency ?? 'NGN';

    // ── 0. Idempotency (offline-queued sales only) ─────────────────────────────
    // Only the mobile till's offline queue ever sends this — a live
    // checkout has no retry concept and always creates fresh. When it IS
    // present, a matching order means this exact queued sale already
    // synced (an earlier attempt succeeded but the response was lost —
    // dropped connection on the way back, app killed mid-request, etc.)
    // and the sync retried. Return the original result rather than
    // creating a duplicate order/payment/stock deduction for one sale.
    if (dto.idempotencyKey) {
      const existing = await this.findByIdempotencyKey(
        companyId,
        dto.idempotencyKey,
      );
      if (existing) return existing;
    }

    // ── 1. Create order ────────────────────────────────────────────────────────
    // Was hardcoded to 'payment_first', which createManualOrder's own
    // Enterprise-only gate then silently downgraded to 'stock_first' for
    // every other plan — meaning the field here did nothing below
    // Enterprise and was actively misleading above it (asking for no
    // stock check on a walk-up till sale). Forwarded as-is instead: the
    // admin UI only shows a fulfillment-model picker to Enterprise
    // merchants (mirroring the manual-order form), so every other plan
    // simply never sends this and gets createManualOrder's stock_first
    // default — the gate that decides who MAY use payment_first still
    // lives in exactly one place.
    const order = await this.manualOrders.createManualOrder(
      companyId,
      {
        storeId: dto.storeId,
        currency,
        channel: 'pos',
        fulfillmentModel: dto.fulfillmentModel,
        originInventoryLocationId: dto.originInventoryLocationId,
        skipDraft: false,
      },
      actor,
    );

    const orderId = order.id;

    // Stamped immediately (before any step that could fail) so a retried
    // sync — even one that fails before completeCheckout finishes — has
    // something to dedupe against on its next attempt. This is a
    // deliberate exception to "delete the aborted order on failure"
    // below: deleteAbortedOrder still runs and removes this row along
    // with everything else, so a genuinely-failed attempt doesn't leave
    // a stale key blocking a real retry.
    //
    // The unique index on (companyId, idempotencyKey) is the real guard
    // against two concurrent syncs for the same queued sale racing past
    // the findByIdempotencyKey check above (both find nothing, both
    // create an order) — the loser hits 23505 here. Rather than surface
    // that as a 500, delete this order (nothing external has happened
    // yet) and return whichever order actually won the race.
    if (dto.idempotencyKey) {
      try {
        await this.db
          .update(orders)
          .set({
            idempotencyKey: dto.idempotencyKey,
            updatedAt: new Date(),
          } as any)
          .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
          .execute();
      } catch (err: any) {
        if (this.isUniqueViolation(err)) {
          await this.deleteAbortedOrder(companyId, orderId).catch(
            console.error,
          );
          const winner = await this.findByIdempotencyKey(
            companyId,
            dto.idempotencyKey,
          );
          if (winner) return winner;
        }
        throw err;
      }
    }

    // Link the picked customer immediately so the order carries them even if
    // a later step fails, and so the invoice is drafted against them.
    if (dto.customerId) {
      await this.db
        .update(orders)
        .set({ customerId: dto.customerId, updatedAt: new Date() } as any)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .execute();
    }

    // Steps 2–9 can't share one DB transaction — applyDiscount and
    // recordInvoicePayment open their own transactions internally, which
    // would deadlock inside an outer tx. Instead, any failure before the
    // payment is recorded deletes the half-built order so no orphan
    // drafts pile up.
    let paymentRecorded = false;
    try {
      return await this.completeCheckout(
        companyId,
        dto,
        actor,
        order,
        currency,
        () => {
          paymentRecorded = true;
        },
      );
    } catch (err) {
      if (!paymentRecorded) {
        await this.deleteAbortedOrder(companyId, orderId).catch(console.error);
      }
      throw err;
    }
  }

  private async completeCheckout(
    companyId: string,
    dto: POSCheckoutInput,
    actor: User,
    order: { id: string; orderNumber: string },
    currency: string,
    onPaymentRecorded: () => void,
  ) {
    const orderId = order.id;

    // ── 2. Add variant items ───────────────────────────────────────────────────
    for (const item of dto.items) {
      await this.manualOrders.addItem(
        companyId,
        {
          orderId,
          variantId: item.variantId,
          quantity: item.quantity,
          unitPrice: item.unitPrice ?? undefined,
        },
        false,
        actor,
      );
    }

    // ── 2b. Add bundles, each with the variants picked for it ──────────────────
    // An offline-queued sale already happened at the counter, so its stock
    // isn't re-checked here; step 10's forced path takes it below zero.
    const bundleLines: {
      variantId: string | null;
      quantity: number;
      metadata: unknown;
    }[] = [];
    for (const bundle of dto.bundleItems ?? []) {
      const line = await this.manualOrders.addBundleItem(
        companyId,
        {
          orderId,
          bundleProductId: bundle.bundleProductId,
          quantity: bundle.quantity,
          selections: bundle.selections,
          unitPrice: bundle.unitPrice ?? undefined,
        },
        actor,
        undefined,
        { skipStockCheck: !!dto.idempotencyKey },
      );
      bundleLines.push({
        variantId: line.variantId,
        quantity: Number(line.quantity),
        metadata: line.metadata,
      });
    }
    // What the sale takes from stock: plain lines plus every bundle's picks.
    const stockLines = [...dto.items, ...bundleLines];

    // ── 3. Add custom items ────────────────────────────────────────────────────
    for (const item of dto.customItems) {
      await this.manualOrders.addCustomItem(
        companyId,
        {
          orderId,
          storeId: dto.storeId,
          name: item.name,
          unitPrice: item.unitPrice,
          quantity: item.quantity,
          note: item.note,
          currency,
        },
        actor,
      );
    }

    // ── 4. Apply discounts (incl. loyalty redemption) ──────────────────────────
    // Loyalty is quoted server-side from settings/balance and folded into
    // the order's own discount step, so invoice + payment totals are right
    // from the start. Points are only burned after payment succeeds.
    let loyaltyDiscountMajor = 0;
    if (dto.customerId && (dto.loyaltyPoints ?? 0) > 0) {
      const { discountMinor } = await this.loyalty.quoteRedemption(
        companyId,
        dto.customerId,
        dto.loyaltyPoints!,
      );
      loyaltyDiscountMajor = discountMinor / 100;
    }

    const allDiscounts = [
      ...dto.discounts,
      ...(loyaltyDiscountMajor > 0
        ? [{ label: 'Loyalty points', amount: loyaltyDiscountMajor }]
        : []),
    ];

    if (allDiscounts.length > 0) {
      const totalDiscount = allDiscounts.reduce((sum, d) => sum + d.amount, 0);
      const discountNote = allDiscounts.map((d) => d.label).join(', ');

      await this.manualOrders.applyDiscount(
        companyId,
        orderId,
        { type: 'flat', value: totalDiscount },
        actor,
      );

      if (!dto.note && discountNote) {
        await this.db
          .update(orders)
          .set({ note: discountNote, updatedAt: new Date() } as any)
          .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
          .execute();
      }
    }

    // ── 4b. Shipping fee ────────────────────────────────────────────────────────
    // Same OrdersService.updateShippingFee path the standalone order's
    // shipping-fee editor uses. Must run after discount above — it reads
    // the order's current discountTotal to recompute total, so applying
    // it first would have this overwrite that recalculation with a stale
    // (pre-discount) figure.
    if (dto.shippingFee && dto.shippingFee > 0) {
      await this.orders_.updateShippingFee(
        companyId,
        orderId,
        dto.shippingFee,
        actor,
      );
    }

    // ── 5. Submit for payment (draft → pending_payment) ────────────────────────
    await this.manualOrders.submitForPayment(
      companyId,
      orderId,
      actor,
      undefined,
      { skipInvoice: true },
    );

    // ── 6–8. Invoice, or tax straight onto the order ───────────────────────────
    // With the Invoicing plugin off, no invoice is created at all — tax is
    // applied to the order itself and the payment recorded against it, the
    // same arithmetic either way so the sale totals identically.
    const invoicingOn = await this.manualOrders.isInvoicingEnabled(companyId);

    let invoiceId: string | null = null;
    let totalMinor: number;

    if (invoicingOn) {
      const invoice = await this.manualOrders.syncInvoiceAfterItems(
        companyId,
        orderId,
        { skipPlanGate: true },
      );

      if (!invoice) {
        throw new BadRequestException('Failed to create invoice for POS order');
      }

      if (dto.applyVat) {
        await this.applyStoreTax(companyId, dto.storeId, invoice.id);
        // applyStoreTax only updates the invoice's own totals — the order
        // row (order.taxTotal/order.total) doesn't read from the invoice
        // automatically, so without this a POS sale with VAT applied
        // showed correct tax on the invoice but not on the order itself
        // (order list, analytics, the order's own detail page).
        await this.manualOrders.recalculateTotals(companyId, orderId);
      }

      const issuedInvoice = await this.invoiceService.issueInvoice(
        invoice.id,
        { storeId: dto.storeId },
        companyId,
        actor.id,
        undefined,
        { autoSyncZoho: false },
      );

      invoiceId = issuedInvoice.id;
      totalMinor = Number(issuedInvoice.totalMinor ?? 0);
    } else {
      const tax = dto.applyVat
        ? await this.getApplicablePosTax(companyId, dto.storeId)
        : null;
      await this.manualOrders.recalculateTotalsWithTax(companyId, orderId, tax);

      const [row] = await this.db
        .select({ totalMinor: orders.totalMinor })
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .execute();
      totalMinor = Number(row?.totalMinor ?? 0);
    }

    const totalMajor = totalMinor / 100;

    // payment_first (Enterprise only — see createManualOrder's gate):
    // the counter is recording a sale to invoice. Nothing is fulfilled
    // here; stock is checked and taken at dispatch
    // (order-dispatch.service.ts's own payment_first branch), same as any
    // other payment_first order. Steps 9-10 below (full payment, reserve
    // and fulfil) are the stock_first path.
    //
    // The cashier may take money now, a deposit or the whole total, and
    // may hold the order's stock at this location so it can't be sold to
    // anyone else before dispatch. Both are optional: no amount sends
    // the order to its invoice unpaid, as before.
    //
    // Requires an invoice: payment_first is Enterprise-only, and Enterprise
    // always has invoicing, so without one the order is stock_first.
    if (dto.fulfillmentModel === 'payment_first' && invoiceId) {
      const creditMajor = this.storeCreditToUse(dto, totalMajor);
      const amountPaid = Math.round(Number(dto.amountPaid ?? 0) * 100) / 100;
      if (round2(creditMajor + amountPaid) > totalMajor) {
        throw new BadRequestException(
          `Amount paid (${round2(creditMajor + amountPaid).toLocaleString()}) is more than the order total (${totalMajor.toLocaleString()}).`,
        );
      }

      let deposit: {
        paymentId: string;
        receiptId: string | null;
        receiptNumber: string | null;
      } | null = null;
      // Store credit first: if the balance falls short, nothing is paid.
      if (creditMajor > 0) {
        deposit = await this.recordTillPayment(
          companyId,
          actor,
          invoiceId,
          orderId,
          creditMajor,
          'store_credit',
          currency,
          dto,
        );
        onPaymentRecorded();
      }
      if (amountPaid > 0) {
        deposit = await this.recordTillPayment(
          companyId,
          actor,
          invoiceId,
          orderId,
          amountPaid,
          dto.paymentMethod === 'pos_machine' ? 'pos' : dto.paymentMethod,
          currency,
          dto,
        );
      }

      onPaymentRecorded();

      // After the sale is safe: a hold that can't be placed mustn't undo
      // a sale (and a payment) that has already happened.
      let stockHeld = false;
      let holdShortfalls: Array<{
        variantId: string;
        quantity: number;
        name: string | null;
      }> = [];
      let holdError: string | null = null;
      if (dto.holdStock) {
        try {
          const held = await this.manualOrders.holdStock(
            companyId,
            orderId,
            actor,
          );
          stockHeld = true;
          holdShortfalls = held.shortfalls;
        } catch (err) {
          holdError =
            err instanceof Error ? err.message : 'Stock could not be held.';
        }
      }

      if (
        !dto.customerId &&
        (dto.customer?.name || dto.customer?.phone || dto.customer?.email)
      ) {
        this.findOrCreateCustomer(
          companyId,
          dto.storeId,
          orderId,
          dto.customer,
        ).catch(console.error);
      }

      const takenMajor = round2(creditMajor + amountPaid);
      const balanceMajor = round2(totalMajor - takenMajor);
      this.notifications
        .create({
          companyId,
          storeId: dto.storeId,
          type: 'payment_received',
          title:
            takenMajor <= 0
              ? 'POS order sent to invoice'
              : balanceMajor > 0
                ? 'POS deposit taken'
                : 'POS order paid',
          body:
            takenMajor <= 0
              ? `${currency} ${totalMajor.toLocaleString()} invoiced — Order #${order.orderNumber}`
              : `${currency} ${takenMajor.toLocaleString()} paid of ${totalMajor.toLocaleString()}${creditMajor > 0 ? ` (${creditMajor.toLocaleString()} from store credit)` : ''} — Order #${order.orderNumber}`,
          data: {
            orderId,
            orderNumber: order.orderNumber,
            invoiceId,
            fulfilled: false,
          },
          channel: 'both',
        })
        .catch(console.error);

      await this.cache.bumpCompanyVersion(companyId);
      this.announce(companyId, orderId, actor.id);

      return {
        orderId,
        orderNumber: order.orderNumber,
        invoiceId,
        paymentId: deposit?.paymentId ?? null,
        receiptId: deposit?.receiptId ?? null,
        receiptNumber: deposit?.receiptNumber ?? null,
        totalMinor,
        totalMajor,
        amountPaidMajor: takenMajor,
        storeCreditMajor: creditMajor,
        balanceMajor,
        stockHeld,
        holdShortfalls,
        holdError,
        currency,
        fulfillmentModel: 'payment_first' as const,
      };
    }

    // ── 9. Record payment ──────────────────────────────────────────────────────
    const method =
      dto.paymentMethod === 'pos_machine' ? 'pos' : dto.paymentMethod;

    let paymentId: string;
    let receiptId: string | null;
    let receiptNumber: string | null;

    // Part (or all) from the customer's store credit, recorded first: if
    // the balance falls short, the sale stops before any money is taken.
    const creditMajor = this.storeCreditToUse(dto, totalMajor);
    const restMajor = round2(totalMajor - creditMajor);
    let creditPayment: Awaited<
      ReturnType<POSService['recordTillPayment']>
    > | null = null;
    if (creditMajor > 0) {
      creditPayment = await this.recordTillPayment(
        companyId,
        actor,
        invoiceId,
        orderId,
        creditMajor,
        'store_credit',
        currency,
        dto,
      );
      onPaymentRecorded();
    }

    if (creditPayment && restMajor <= 0) {
      paymentId = creditPayment.paymentId;
      receiptId = creditPayment.receiptId;
      receiptNumber = creditPayment.receiptNumber;
    } else if (creditPayment) {
      const rest = await this.recordTillPayment(
        companyId,
        actor,
        invoiceId,
        orderId,
        restMajor,
        method,
        currency,
        dto,
      );
      paymentId = rest.paymentId;
      receiptId = rest.receiptId;
      receiptNumber = rest.receiptNumber;
    } else if (invoiceId) {
      const recorded = await this.paymentService.recordInvoicePayment(
        {
          invoiceId,
          amount: totalMajor,
          currency,
          method,
          reference: null,
          meta: tillPaymentMeta(dto, method, totalMajor),
        },
        companyId,
        actor.id,
      );
      paymentId = recorded.paymentId;
      receiptId = recorded.receiptId ?? null;
      receiptNumber = recorded.receipt?.receiptNumber ?? null;
    } else {
      // The POS notification below is the richer one, so the generic
      // "Order fully paid" one is skipped rather than sent twice.
      const recorded = await this.paymentService.recordOrderPayment(
        { orderId, amount: totalMajor, currency, method, reference: null },
        companyId,
        actor.id,
        { skipNotification: true },
      );
      paymentId = recorded.paymentId;
      receiptId = recorded.receipt?.id ?? null;
      receiptNumber = recorded.receipt?.receiptNumber ?? null;
    }

    onPaymentRecorded();

    // ── 9b. Burn loyalty points now that payment is recorded ──────────────────
    if (dto.customerId && (dto.loyaltyPoints ?? 0) > 0) {
      await this.loyalty.burnPointsForOrder(
        companyId,
        dto.customerId,
        orderId,
        dto.loyaltyPoints!,
        {
          discountMinor: Math.round(loyaltyDiscountMajor * 100),
          currency,
          by: { userId: actor.id },
        },
      );
    }

    // ── 10. Reserve + fulfill inventory + mark fulfilled ───────────────────────
    // Offline-queued sales (idempotencyKey present) get one extra
    // allowance: if the normal guarded reserve/fulfill rejects for
    // insufficient stock, force the deduction through anyway instead of
    // failing the sync. By the time this runs, the sale already
    // happened at the counter — money changed hands, the customer left
    // with the goods — while the till was offline and couldn't have
    // known someone else (or this same till) had already sold the last
    // unit. Rejecting here doesn't undo the sale, it just leaves it
    // permanently un-synced. See docs/pos-gaps/offline-mode.md #3.
    //
    // A live (online) checkout has no idempotencyKey and gets no such
    // allowance — the guard stays exactly as strict as it's always
    // been for a cashier selling in front of a customer right now.
    const isOfflineSync = !!dto.idempotencyKey;
    let overStockedItems: { variantId: string; quantity: number }[] = [];

    try {
      await this.db.transaction(async (tx) => {
        const origin = dto.originInventoryLocationId;

        // Summed per variant: reserveForOrderInTx takes the sale's total for
        // a variant, so the same item rung up twice must be added first.
        for (const [variantId, qty] of sumQtyByVariant(stockLines)) {
          await this.stock.reserveForOrderInTx(
            tx,
            companyId,
            orderId,
            origin,
            variantId,
            qty,
            `POS sale — Order #${order.orderNumber}`,
          );
        }

        await this.stock.fulfillOrderReservationsInTx(tx, companyId, orderId);
        await this.markOrderFulfilledInTx(tx, companyId, orderId, actor.id);
      });
    } catch (err) {
      if (!isOfflineSync) throw err;

      // Forced path: skip the shared service's stock-availability guard
      // entirely rather than weaken it for every other caller (transfers,
      // manual orders, refunds all rely on it staying strict). This does
      // the same reserve→fulfill→mark-fulfilled work, just without the
      // "insufficient stock" rejection.
      overStockedItems = await this.forceReserveAndFulfillInTx(
        companyId,
        orderId,
        order.orderNumber,
        dto.originInventoryLocationId,
        [...sumQtyByVariant(stockLines)].map(([variantId, quantity]) => ({
          variantId,
          quantity,
        })),
        actor.id,
      );
    }

    if (overStockedItems.length > 0) {
      this.notifications
        .create({
          companyId,
          storeId: dto.storeId,
          type: 'stock_oversold',
          title: 'Offline sale oversold stock',
          body: `Order #${order.orderNumber} synced from an offline sale and pushed ${overStockedItems.length} item(s) below zero stock — review and reconcile.`,
          data: {
            orderId,
            orderNumber: order.orderNumber,
            items: overStockedItems,
          },
          channel: 'both',
        })
        .catch(console.error);
    }

    // ── 11. Link customer, and their loyalty points ───────────────────────────
    // A picked customer was linked at order creation; fall back to
    // find-or-create from the free-text fields (non-blocking). The sale is
    // paid in full, so the customer earns points now: till payments are
    // recorded inside this sale's transaction and don't announce
    // payment.succeeded, so LoyaltyEarnListener never sees them. Before,
    // only a till sale with no invoice earned anything.
    const earnPoints = (customerId: string | null | undefined) =>
      customerId
        ? this.loyalty
            .creditForOrder(companyId, customerId, orderId, totalMajor)
            .catch(console.error)
        : undefined;
    if (dto.customerId) {
      void earnPoints(dto.customerId);
    } else if (
      dto.customer?.name ||
      dto.customer?.phone ||
      dto.customer?.email
    ) {
      this.findOrCreateCustomer(companyId, dto.storeId, orderId, dto.customer)
        .then((customer) => earnPoints((customer as { id?: string })?.id))
        .catch(console.error);
    }

    // ── 12. Notification (non-blocking) ───────────────────────────────────────
    this.notifications
      .create({
        companyId,
        storeId: dto.storeId,
        type: 'payment_received',
        title: 'POS Sale complete',
        body: `${currency} ${totalMajor.toLocaleString()} via ${
          creditMajor <= 0
            ? paymentMethodInSentence(method)
            : restMajor <= 0
              ? 'store credit'
              : `${paymentMethodInSentence(method)} and ${currency} ${creditMajor.toLocaleString()} store credit`
        } — Order #${order.orderNumber}`,
        data: {
          orderId,
          orderNumber: order.orderNumber,
          paymentId,
          receiptId,
          fulfilled: true,
        },
        channel: 'both',
      })
      .catch(console.error);

    await this.cache.bumpCompanyVersion(companyId);
    this.announce(companyId, orderId, actor.id);

    return {
      orderId,
      orderNumber: order.orderNumber,
      invoiceId,
      paymentId,
      receiptId,
      receiptNumber,
      totalMinor,
      totalMajor,
      storeCreditMajor: creditMajor,
      currency,
      fulfillmentModel: 'stock_first' as const,
    };
  }

  /**
   * How much of a till sale the customer's store credit pays: what was
   * asked, never more than is owed. Needs a customer on the sale; their
   * balance itself is checked when the credit is spent.
   */
  private storeCreditToUse(dto: POSCheckoutInput, owedMajor: number) {
    const asked = round2(Number(dto.storeCreditAmount ?? 0));
    if (!(asked > 0)) return 0;
    if (!dto.customerId) {
      throw new BadRequestException(
        'Pick the customer to pay with their store credit.',
      );
    }
    return Math.min(asked, round2(owedMajor));
  }

  /** One payment at the till, against the invoice or, with none, the
   * order. */
  private async recordTillPayment(
    companyId: string,
    actor: User,
    invoiceId: string | null,
    orderId: string,
    amountMajor: number,
    method: 'cash' | 'pos' | 'bank_transfer' | 'store_credit',
    currency: string,
    dto: POSCheckoutInput,
  ) {
    if (invoiceId) {
      const recorded = await this.paymentService.recordInvoicePayment(
        {
          invoiceId,
          amount: amountMajor,
          currency,
          method,
          reference: null,
          meta: tillPaymentMeta(dto, method, amountMajor),
        },
        companyId,
        actor.id,
      );
      return {
        paymentId: recorded.paymentId,
        receiptId: recorded.receiptId ?? null,
        receiptNumber: recorded.receipt?.receiptNumber ?? null,
      };
    }
    // The POS notification is the richer one, so the generic "Order fully
    // paid" one is skipped rather than sent twice.
    const recorded = await this.paymentService.recordOrderPayment(
      { orderId, amount: amountMajor, currency, method, reference: null },
      companyId,
      actor.id,
      { skipNotification: true },
    );
    return {
      paymentId: recorded.paymentId,
      receiptId: recorded.receipt?.id ?? null,
      receiptNumber: recorded.receipt?.receiptNumber ?? null,
    };
  }

  // ── Private helpers ──────────────────────────────────────────────────────────

  /**
   * The sale is done: paid, and handed over or held. Its payment fired
   * before the till marked it fulfilled, so a sale for delivery is looked
   * at again now, packed.
   */
  private announce(companyId: string, orderId: string, actorId: string) {
    this.events?.emit('order.changed', { companyId, orderId, actorId });
  }

  private isUniqueViolation(err: any) {
    return err?.code === '23505';
  }

  private async markOrderFulfilledInTx(
    tx: DbType,
    companyId: string,
    orderId: string,
    actorUserId: string,
  ) {
    await tx
      .update(orders)
      .set({
        status: 'fulfilled',
        fulfilledAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .execute();

    await tx.insert(orderEvents).values({
      companyId,
      orderId,
      type: 'fulfilled',
      fromStatus: 'paid',
      toStatus: 'fulfilled',
      actorUserId,
      message: 'Auto-fulfilled at POS — goods handed over at counter',
    } as any);
  }

  /**
   * The offline-sync fallback for step 10 — same reserve→fulfill→mark-
   * fulfilled outcome as the normal guarded path, but the availability
   * check that path enforces (via InventoryStockService's shared
   * WHERE-guarded UPDATEs) is skipped entirely here rather than made
   * optional on the shared service. Every other caller of
   * InventoryStockService — transfers, manual orders, refunds — needs
   * that guard to stay unconditional; only an offline-queued POS sale
   * (after the fact — the sale already happened at the counter) gets
   * this allowance.
   *
   * One inventory_items row per variant is updated directly (available
   * -= qty, no floor), each logged to the ledger as 'pos_deduct_forced'
   * so the movement is visible and distinguishable from a normal
   * deduction. Returns the list of items that actually went negative,
   * for the merchant-facing notification — not every item in an
   * offline sale is necessarily oversold, so this only flags the ones
   * that were.
   */
  private async forceReserveAndFulfillInTx(
    companyId: string,
    orderId: string,
    orderNumber: string,
    locationId: string,
    items: { variantId: string; quantity: number }[],
    actorUserId: string,
  ): Promise<{ variantId: string; quantity: number }[]> {
    const oversold: { variantId: string; quantity: number }[] = [];

    await this.db.transaction(async (tx) => {
      for (const item of items) {
        if (item.quantity <= 0) continue;

        const [before] = await tx
          .select({ available: inventoryItems.available })
          .from(inventoryItems)
          .where(
            and(
              eq(inventoryItems.companyId, companyId),
              eq(inventoryItems.locationId, locationId),
              eq(inventoryItems.productVariantId, item.variantId),
            ),
          )
          .limit(1)
          .execute();

        const availableBefore = before?.available ?? 0;
        if (availableBefore - item.quantity < 0) {
          oversold.push({ variantId: item.variantId, quantity: item.quantity });
        }

        // Upsert-by-hand: most rows already exist (the guarded path
        // above would have found and updated them); this only differs
        // by having no floor on the result.
        if (before) {
          await tx
            .update(inventoryItems)
            .set({
              available: sql<number>`${inventoryItems.available} - ${item.quantity}`,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(inventoryItems.companyId, companyId),
                eq(inventoryItems.locationId, locationId),
                eq(inventoryItems.productVariantId, item.variantId),
              ),
            )
            .execute();
        } else {
          // No inventory_items row for this variant+location at all
          // (never stocked here) — same edge case
          // InventoryStockService.adjustInventoryInTx handles by
          // reading the location's storeId first; mirrored here rather
          // than reused since that method's own negative-stock guard is
          // exactly what this path exists to bypass.
          const loc = await tx.query.inventoryLocations.findFirst({
            columns: { storeId: true },
            where: (f, { and, eq }) =>
              and(eq(f.companyId, companyId), eq(f.id, locationId)),
          });

          await tx.insert(inventoryItems).values({
            companyId,
            storeId: loc?.storeId,
            locationId,
            productVariantId: item.variantId,
            available: -item.quantity,
            reserved: 0,
            safetyStock: 0,
          } as any);
        }

        await this.ledger.logInTx(tx, {
          companyId,
          locationId,
          productVariantId: item.variantId,
          type: 'pos_deduct_forced',
          deltaAvailable: -item.quantity,
          ref: { refType: 'order', refId: orderId },
          note: `Offline POS sale — Order #${orderNumber} (synced after the fact, stock guard bypassed)`,
          meta: { availableBefore, requestedQty: item.quantity },
        });

        // No inventoryReservations row exists yet for this forced path
        // (the guarded reserve above never succeeded), so there's
        // nothing to release/mark-fulfilled there — available was
        // deducted directly, matching what the guarded path's net
        // effect would have been (reserve then immediately fulfill).
      }

      await this.markOrderFulfilledInTx(tx, companyId, orderId, actorUserId);
    });

    return oversold;
  }

  /**
   * Reconstructs checkout()'s response shape from an already-completed
   * order, for a retried offline-queue sync that matches an existing
   * idempotencyKey. Returns null if no order has this key yet (the
   * normal case — most sync attempts are the first and only one).
   *
   * Deliberately re-reads from the order/invoice/payment rows rather
   * than caching the original response anywhere: the order is the
   * single source of truth, and this way a sync retried much later
   * (e.g. after a manual correction to the order) still reflects
   * reality instead of a stale snapshot from the first attempt.
   */
  private async findByIdempotencyKey(
    companyId: string,
    idempotencyKey: string,
  ) {
    const [order] = await this.db
      .select({
        id: orders.id,
        orderNumber: orders.orderNumber,
        currency: orders.currency,
        totalMinor: orders.totalMinor,
        fulfillmentModel: orders.fulfillmentModel,
      })
      .from(orders)
      .where(
        and(
          eq(orders.companyId, companyId),
          eq(orders.idempotencyKey, idempotencyKey),
        ),
      )
      .limit(1)
      .execute();

    if (!order) return null;

    const [invoice] = await this.db
      .select({ id: invoices.id })
      .from(invoices)
      .where(
        and(
          eq(invoices.companyId, companyId),
          eq(invoices.orderId, order.id),
          eq(invoices.type, 'invoice'),
        ),
      )
      .limit(1)
      .execute();

    const [payment] = await this.db
      .select({ id: payments.id })
      .from(payments)
      .where(
        and(eq(payments.companyId, companyId), eq(payments.orderId, order.id)),
      )
      .limit(1)
      .execute();

    const [receipt] = payment
      ? await this.db
          .select({
            id: paymentReceipts.id,
            receiptNumber: paymentReceipts.receiptNumber,
          })
          .from(paymentReceipts)
          .where(
            and(
              eq(paymentReceipts.companyId, companyId),
              eq(paymentReceipts.paymentId, payment.id),
            ),
          )
          .limit(1)
          .execute()
      : [undefined];

    const totalMinor = Number(order.totalMinor ?? 0);

    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      invoiceId: invoice?.id ?? null,
      paymentId: payment?.id ?? null,
      receiptId: receipt?.id ?? null,
      receiptNumber: receipt?.receiptNumber ?? null,
      totalMinor,
      totalMajor: totalMinor / 100,
      currency: order.currency,
      fulfillmentModel: order.fulfillmentModel,
    };
  }

  /**
   * Removes an order that failed mid-checkout before any payment existed.
   * No payment has been taken and no points burned, so a hard delete is
   * safe, once the stock is given back: step 2's addItem reserves each
   * line it adds on a Stock First order, so a sale that fails after one
   * line went in (the next is out of stock, the invoice fails...) holds
   * that stock. Deleting the order without releasing it left the stock
   * held by an order nobody could find.
   */
  private async deleteAbortedOrder(companyId: string, orderId: string) {
    await this.db.transaction(async (tx) => {
      await this.stock.releaseOrderReservationsInTx(tx, companyId, orderId);
      await tx.execute(sql`
        DELETE FROM inventory_reservations
        WHERE company_id = ${companyId} AND order_id = ${orderId}
      `);
      await tx.execute(sql`
        DELETE FROM invoice_lines
        WHERE invoice_id IN (
          SELECT id FROM invoices
          WHERE company_id = ${companyId} AND order_id = ${orderId}
        )
      `);
      await tx.execute(sql`
        DELETE FROM invoices
        WHERE company_id = ${companyId} AND order_id = ${orderId}
      `);
      await tx.execute(sql`
        DELETE FROM order_events
        WHERE company_id = ${companyId} AND order_id = ${orderId}
      `);
      await tx.execute(sql`
        DELETE FROM order_custom_items
        WHERE company_id = ${companyId} AND order_id = ${orderId}
      `);
      await tx.execute(sql`
        DELETE FROM order_items
        WHERE company_id = ${companyId} AND order_id = ${orderId}
      `);
      await tx.execute(sql`
        DELETE FROM orders
        WHERE company_id = ${companyId} AND id = ${orderId}
      `);
    });
  }

  /**
   * The single tax that applies automatically at the till for a store —
   * store-specific first (a tax row scoped to this exact storeId), and
   * only if none exists, the company default (storeId IS NULL). Was
   * previously store-only with no fallback, meaning any store without
   * its own tax row silently applied no tax at all even when the
   * company had a default tax with applyToPos on — the same
   * store-then-fallback order TaxService.list() already uses elsewhere,
   * just not shared code (that method returns every matching row for
   * management UI; this needs exactly one, or none).
   */
  private async getApplicablePosTax(companyId: string, storeId: string) {
    const activeAndPos = (extra: ReturnType<typeof eq>) =>
      and(
        eq(taxes.companyId, companyId),
        eq(taxes.isActive, true),
        // The till's own flag, so a tax can apply here without applying
        // to the storefront (and vice versa). Defaults to true, so
        // existing rows keep taxing POS sales exactly as before.
        eq(taxes.applyToPos, true),
        extra,
      );

    const [storeTax] = await this.db
      .select()
      .from(taxes)
      .where(activeAndPos(eq(taxes.storeId, storeId)))
      .orderBy(desc(taxes.isDefault), desc(taxes.createdAt))
      .limit(1)
      .execute();

    if (storeTax) return storeTax;

    const [defaultTax] = await this.db
      .select()
      .from(taxes)
      .where(activeAndPos(sql`${taxes.storeId} IS NULL` as any))
      .orderBy(desc(taxes.isDefault), desc(taxes.createdAt))
      .limit(1)
      .execute();

    return defaultTax ?? null;
  }

  /** Read-only lookup for the POS UI to show/calculate the real tax
   * rate instead of a hardcoded guess. */
  async getPosTax(companyId: string, storeId: string) {
    const tax = await this.getApplicablePosTax(companyId, storeId);
    if (!tax) return null;
    return {
      id: tax.id,
      name: tax.name,
      rateBps: tax.rateBps,
      isInclusive: tax.isInclusive,
    };
  }

  /**
   * The account a customer paying by transfer at the till should send
   * money to — picked the same way online checkout picks it (marked for
   * checkout, this store's own, then sortOrder),
   * so a customer is never told two different accounts. Only the fields
   * the customer needs. On the POS channel rather than the bank-accounts
   * API because that needs payments.read, which cashiers on the staff
   * role don't have — same reasoning as getPosTax.
   */
  async getPosTransferAccount(companyId: string, storeId: string) {
    const [account] = await this.db
      .select({
        bankName: bankAccounts.bankName,
        accountName: bankAccounts.accountName,
        accountNumber: bankAccounts.accountNumber,
        sortCode: bankAccounts.sortCode,
      })
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.companyId, companyId),
          eq(bankAccounts.usableForCheckout, true),
          eq(bankAccounts.storeId, storeId),
        ),
      )
      .orderBy(asc(bankAccounts.sortOrder))
      .limit(1)
      .execute();

    return account ?? null;
  }

  /**
   * Money in and out at the till over a window (the till sends its own
   * local midnight as `from`, so "today" is the shop's day, not UTC's),
   * by payment method — what a cashier needs to check the cash drawer and
   * the bank app at closing.
   *
   * Taken: succeeded payments on POS orders at this store, dated by when
   * the money arrived. A POS order is one sold at the till (sold_at_till),
   * not one whose channel says 'pos': the channel of a till sale can be
   * put right later (a WhatsApp customer), and its money still came
   * through this drawer. Refunded: set against the method of the sale they
   * reversed — POS has no split tender, so each sale has one payment
   * method. Two sources, because the till's whole-sale refund
   * (OrdersService.refundFulfilledOrder) writes no refunds row, only a
   * 'refunded' order event; orders that do have refunds rows are counted
   * from those instead, so nothing is counted twice.
   */
  async getPosDaySummary(
    companyId: string,
    storeId: string,
    fromRaw: string,
    toRaw?: string,
  ) {
    if (!storeId) throw new BadRequestException('storeId is required.');
    const from = new Date(fromRaw);
    const to = toRaw ? new Date(toRaw) : new Date();
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      throw new BadRequestException('from and to must be valid dates.');
    }
    if (to <= from) {
      throw new BadRequestException('to must be after from.');
    }
    if (to.getTime() - from.getTime() > 31 * 24 * 60 * 60 * 1000) {
      throw new BadRequestException('The summary covers at most 31 days.');
    }

    const takenRes = await this.db.execute(sql`
      SELECT p.method AS method,
             COALESCE(SUM(p.amount_minor), 0)::bigint AS amount_minor,
             COUNT(*)::int AS count
      FROM payments p
      JOIN orders o ON o.id = p.order_id
      WHERE p.company_id = ${companyId}
        AND o.store_id = ${storeId}
        AND o.sold_at_till
        AND p.status = 'succeeded'
        AND COALESCE(p.received_at, p.created_at) >= ${from.toISOString()}::timestamptz
        AND COALESCE(p.received_at, p.created_at) < ${to.toISOString()}::timestamptz
      GROUP BY p.method
    `);

    const refundedRes = await this.db.execute(sql`
      WITH pos_refunds AS (
        SELECT r.order_id, r.amount_minor
        FROM refunds r
        JOIN orders o ON o.id = r.order_id
        WHERE r.company_id = ${companyId}
          AND o.store_id = ${storeId}
          AND o.sold_at_till
          AND r.created_at >= ${from.toISOString()}::timestamptz
          AND r.created_at < ${to.toISOString()}::timestamptz
          -- Kept as store credit: no money left the till.
          AND r.destination <> 'store_credit'
        UNION ALL
        SELECT e.order_id,
               (SELECT COALESCE(SUM(p.amount_minor), 0)
                FROM payments p
                WHERE p.order_id = e.order_id AND p.status = 'succeeded')
        FROM order_events e
        JOIN orders o ON o.id = e.order_id
        WHERE e.company_id = ${companyId}
          AND o.store_id = ${storeId}
          AND o.sold_at_till
          AND e.type = 'refunded'
          AND e.created_at >= ${from.toISOString()}::timestamptz
          AND e.created_at < ${to.toISOString()}::timestamptz
          AND NOT EXISTS (SELECT 1 FROM refunds r2 WHERE r2.order_id = e.order_id)
      )
      SELECT COALESCE(
               (SELECT p.method::text
                FROM payments p
                WHERE p.order_id = pr.order_id AND p.status = 'succeeded'
                ORDER BY p.created_at
                LIMIT 1),
               'other'
             ) AS method,
             COALESCE(SUM(pr.amount_minor), 0)::bigint AS amount_minor,
             COUNT(*)::int AS count
      FROM pos_refunds pr
      GROUP BY 1
    `);

    const rowsOf = (res: unknown): any[] =>
      Array.isArray(res) ? res : ((res as any)?.rows ?? []);

    return buildPosDaySummary(rowsOf(takenRes), rowsOf(refundedRes), from, to);
  }

  private async applyStoreTax(
    companyId: string,
    storeId: string,
    invoiceId: string,
  ) {
    const tax = await this.getApplicablePosTax(companyId, storeId);

    if (!tax) return; // no tax applies at the till — skip

    // Apply tax to all non-shipping invoice lines
    await this.db.execute(
      sql`
        UPDATE invoice_lines
        SET
          tax_id = ${tax.id},
          tax_name = ${tax.name},
          tax_rate_bps = ${tax.rateBps},
          -- Was hardcoded false, ignoring the tax's own isInclusive. A
          -- merchant whose prices already include VAT had it added on top
          -- at the till, overcharging every counter sale.
          tax_inclusive = ${tax.isInclusive}
        WHERE invoice_id = ${invoiceId}
          AND (meta->>'kind' IS NULL OR meta->>'kind' != 'shipping')
      ` as any,
    );

    // Recalculate draft totals with tax applied
    await this.invoiceService.recalculateDraftTotals(companyId, invoiceId);
  }

  private async findOrCreateCustomer(
    companyId: string,
    storeId: string,
    orderId: string,
    input: {
      name?: string | null;
      phone?: string | null;
      email?: string | null;
    },
  ) {
    const phone = input.phone?.trim() || null;
    const email = input.email?.trim().toLowerCase() || null;
    const name = input.name?.trim() || null;

    // Try to find existing customer by phone or email
    if (phone || email) {
      const [existing] = await this.db
        .select({ id: customers.id })
        .from(customers)
        .where(
          and(
            eq(customers.companyId, companyId),
            phone
              ? eq(customers.phone, phone)
              : email
                ? eq(customers.billingEmail, email)
                : undefined,
          ),
        )
        .limit(1)
        .execute();

      if (existing) {
        // Link existing customer to order
        await this.db
          .update(orders)
          .set({ customerId: existing.id, updatedAt: new Date() } as any)
          .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
          .execute();
        return existing;
      }
    }

    // Create new customer
    const displayName = name ?? phone ?? email ?? 'Walk-in Customer';

    const [created] = await this.db
      .insert(customers)
      .values({
        companyId,
        storeId,
        displayName,
        type: 'individual',
        firstName: name?.split(' ')[0] ?? null,
        lastName: name?.split(' ').slice(1).join(' ') || null,
        billingEmail: email ?? null,
        phone: phone ?? null,
        marketingOptIn: false,
        isActive: true,
      } as any)
      .returning({ id: customers.id })
      .execute();

    // Link to order
    await this.db
      .update(orders)
      .set({ customerId: created.id, updatedAt: new Date() } as any)
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .execute();

    return created;
  }
}
