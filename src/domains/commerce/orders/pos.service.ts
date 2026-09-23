// src/domains/pos/pos.service.ts
import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import {
  customers,
  orderEvents,
  orders,
  taxes,
} from 'src/infrastructure/drizzle/schema';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { InvoiceService } from 'src/domains/billing/invoice/invoice.service';
import { NotificationsService } from 'src/domains/notification/in-app/notifications.service';
import { User } from 'src/domains/iam/types/user.type';
import { ManualOrdersService } from './manual-orders.service';
import { OrdersService } from './orders.service';
import { PaymentService } from 'src/domains/billing/payment/services/payment.service';
import { sql } from 'drizzle-orm/sql/sql';
import { InventoryStockService } from '../inventory/services/inventory-stock.service';
import { POSCheckoutInput } from './input/pos-checkout.type';
import { LoyaltyService } from 'src/domains/loyalty/loyalty.service';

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
  ) {}

  async checkout(companyId: string, dto: POSCheckoutInput, actor: User) {
    const currency = dto.currency ?? 'NGN';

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
    // the counter is recording a sale to invoice, not a payment that
    // already happened. Nothing here is paid or fulfilled yet — the
    // invoice is issued and left pending, and stock is only checked and
    // reserved later at dispatch (order-dispatch.service.ts's own
    // payment_first branch), same as any other payment_first order.
    // Steps 9-10 below (record payment, reserve+fulfill stock) are the
    // stock_first-only path; skipping them here is the entire
    // difference between the two fulfillment models at POS checkout.
    // Requires an invoice: payment_first is Enterprise-only, and Enterprise
    // always has invoicing, so without one the order is stock_first.
    if (dto.fulfillmentModel === 'payment_first' && invoiceId) {
      onPaymentRecorded();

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

      this.notifications
        .create({
          companyId,
          storeId: dto.storeId,
          type: 'payment_received',
          title: 'POS order sent to invoice',
          body: `${currency} ${totalMajor.toLocaleString()} invoiced — Order #${order.orderNumber}`,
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

      return {
        orderId,
        orderNumber: order.orderNumber,
        invoiceId,
        paymentId: null,
        receiptId: null,
        receiptNumber: null,
        totalMinor,
        totalMajor,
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

    if (invoiceId) {
      const recorded = await this.paymentService.recordInvoicePayment(
        {
          invoiceId,
          amount: totalMajor,
          currency,
          method,
          reference: null,
          meta: {
            channel: 'pos',
            paymentMethod: dto.paymentMethod,
          },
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
      );
    }

    // ── 10. Reserve + fulfill inventory + mark fulfilled ───────────────────────
    await this.db.transaction(async (tx) => {
      const origin = dto.originInventoryLocationId;

      // Reserve stock for each variant item
      for (const item of dto.items) {
        await this.stock.reserveForOrderInTx(
          tx,
          companyId,
          orderId,
          origin,
          item.variantId,
          item.quantity,
          `POS sale — Order #${order.orderNumber}`,
        );
      }

      // Fulfill reservations — deducts from available immediately
      await this.stock.fulfillOrderReservationsInTx(tx, companyId, orderId);

      // Mark order fulfilled
      await tx
        .update(orders)
        .set({
          status: 'fulfilled',
          fulfilledAt: new Date(),
          updatedAt: new Date(),
        })
        .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
        .execute();

      // Log fulfillment event
      await tx.insert(orderEvents).values({
        companyId,
        orderId,
        type: 'fulfilled',
        fromStatus: 'paid',
        toStatus: 'fulfilled',
        actorUserId: actor.id,
        message: 'Auto-fulfilled at POS — goods handed over at counter',
      } as any);
    });

    // ── 11. Link customer ──────────────────────────────────────────────────────
    // A picked customer was linked at order creation; fall back to
    // find-or-create from the free-text fields (non-blocking).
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

    // ── 12. Notification (non-blocking) ───────────────────────────────────────
    this.notifications
      .create({
        companyId,
        storeId: dto.storeId,
        type: 'payment_received',
        title: 'POS Sale complete',
        body: `${currency} ${totalMajor.toLocaleString()} via ${dto.paymentMethod} — Order #${order.orderNumber}`,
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

    return {
      orderId,
      orderNumber: order.orderNumber,
      invoiceId,
      paymentId,
      receiptId,
      receiptNumber,
      totalMinor,
      totalMajor,
      currency,
      fulfillmentModel: 'stock_first' as const,
    };
  }

  // ── Private helpers ──────────────────────────────────────────────────────────

  /**
   * Removes an order that failed mid-checkout before any payment existed.
   * Nothing external has happened at that point (no stock movement, no
   * payment, no points burned), so a hard delete is safe.
   */
  private async deleteAbortedOrder(companyId: string, orderId: string) {
    await this.db.transaction(async (tx) => {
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
