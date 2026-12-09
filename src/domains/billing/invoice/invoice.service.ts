import {
  lineTaxFields,
  quoteLineTaxes,
} from 'src/domains/commerce/orders/quote-line-taxes';
// src/modules/billing/invoice/services/invoice.service.ts
import {
  BadRequestException,
  Injectable,
  Inject,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, sql, isNull, isNotNull, inArray, lt } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import {
  invoices,
  invoiceLines,
  taxes,
  invoiceBranding,
  orders,
  orderItems,
  orderCustomItems,
  invoiceSeries,
  customers,
  productVariants,
  products,
} from 'src/infrastructure/drizzle/schema';
import { InvoiceTotalsService } from './invoice-totals.service';
import { InvoiceCustomerSnapshot } from './invoice-customer-snapshot';
import { loadCustomerBillTo } from './load-customer-bill-to';
import { resolveInvoiceBankAccount } from './invoice-bank-account';
import { AuditLogService } from 'src/infrastructure/audit/audit-log.service';
import {
  cleanInvoiceNotes,
  invoiceNotes,
  withInvoiceNotes,
} from './invoice-notes';
import { CacheService } from 'src/infrastructure/cache/cache.service';
import { CreateInvoiceFromOrderInput } from './inputs/create-invoice-from-order.input';
import { ListInvoicesQueryInput } from './inputs/list-invoices.query.input';
import { UpdateInvoiceLineInput } from './inputs/update-invoice-line.input';
import { User } from 'src/domains/iam/types/user.type';
import { ZohoInvoicesService } from 'src/domains/integration/zoho/zoho-invoices.service';
import { ZohoService } from 'src/domains/integration/zoho/zoho.service';
import { describeBundlePicks } from 'src/domains/catalog/utils/bundle-selections';
import { applyOrderPaymentsToInvoiceTx } from '../payment/order-payments-to-invoice';

type TxOrDb = DbType | any;

@Injectable()
export class InvoiceService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DbType,
    private readonly totals: InvoiceTotalsService,
    private readonly auditService: AuditLogService,
    private readonly cache: CacheService,
    private readonly zohoInvoices: ZohoInvoicesService,
    private readonly zohoService: ZohoService,
  ) {}

  /**
   * Create a DRAFT invoice from an order.
   * Idempotent thanks to invoices_company_order_type_uq (companyId, orderId, type).
   *
   * NOTE: This method is "tx-aware" so PaymentsService can call it inside a transaction.
   */

  async createDraftFromOrder(
    params: CreateInvoiceFromOrderInput,
    companyId: string,
    ctx?: { tx?: TxOrDb; skipItemsCheck?: boolean },
  ) {
    const tx = ctx?.tx ?? this.db;
    const { orderId } = params;
    const type = params.type ?? 'invoice';

    const [ord] = await tx
      .select()
      .from(orders)
      .where(
        and(
          eq((orders as any).id, orderId),
          eq((orders as any).companyId, companyId),
        ),
      )
      .execute();

    if (!ord) throw new NotFoundException('Order not found');

    const items = await tx
      .select()
      .from(orderItems)
      .where(
        and(
          eq((orderItems as any).orderId, orderId),
          eq((orderItems as any).companyId, companyId),
        ),
      )
      .execute();

    // POS custom items (delivery fees, one-off charges) live in their own
    // table, not order_items — they must still be billed, or a cashier's
    // custom line silently never gets charged to the customer.
    const customItems = await tx
      .select()
      .from(orderCustomItems)
      .where(
        and(
          eq(orderCustomItems.orderId, orderId),
          eq(orderCustomItems.companyId, companyId),
        ),
      )
      .execute();

    if (!items.length && !customItems.length && !ctx?.skipItemsCheck) {
      throw new BadRequestException('Order has no items');
    }

    // Idempotency: return existing invoice if already created for this order/type
    const [existing] = await tx
      .select()
      .from(invoices)
      .where(
        and(
          eq(invoices.companyId, companyId),
          eq(invoices.orderId, orderId),
          eq(invoices.type, type),
        ),
      )
      .execute();

    if (existing) return existing;

    const currency = params.currency ?? (ord as any).currency ?? 'NGN';

    // ✅ resolve order discount
    const orderDiscountMinor =
      Number((ord as any)?.discountTotalMinor ?? 0) > 0
        ? Number((ord as any).discountTotalMinor)
        : Math.round(Number((ord as any)?.discountTotal ?? 0) * 100);

    // The order's customer may have been deleted since the order was
    // placed — production has orders pointing at a customer row that no
    // longer exists. Writing that id would violate the foreign key and
    // fail invoice creation outright, so it is verified first and left
    // null when the customer is gone. customerSnapshot still carries the
    // name for the printed document.
    const resolvedCustomerId = await this.existingCustomerIdTx(
      tx,
      companyId,
      (ord as any).customerId ?? (ord as any).customer_id ?? null,
    );

    const [inv] = await tx
      .insert(invoices)
      .values({
        companyId,
        storeId: params.storeId ?? (ord as any).storeId ?? null,
        orderId,
        // Carried from the order. Without this the column stays null and
        // every report that groups or filters by customer has nothing to
        // work with — the customerSnapshot below is a point-in-time copy
        // for the printed document, not a usable foreign key.
        customerId: resolvedCustomerId,
        type,
        status: 'draft',
        currency,
        subtotalMinor: 0,
        discountMinor: orderDiscountMinor, // ✅
        taxMinor: 0,
        totalMinor: 0,
        paidMinor: 0,
        balanceMinor: 0,
        meta: {
          createdFrom: 'order',
          orderNumber: (ord as any).orderNumber ?? null,
          fulfillmentType: (ord as any).fulfillmentType ?? null,
          shippingMethod: (ord as any).shippingMethod ?? null,
          shippingMethodMeta: (ord as any).shippingMethodMeta ?? null,
        },
      })
      .returning()
      .execute();

    // --- helpers for numeric -> minor ---
    const parseNumeric = (v: any) =>
      Number(typeof v === 'string' ? v : (v ?? 0));

    const toMinorFromMajor = (major: any) =>
      Math.round(parseNumeric(major) * 100);

    const pickMinor = (minor: any, major: any) => {
      const m = Number(minor ?? 0);
      if (m > 0) return m;
      return toMinorFromMajor(major);
    };

    // An order made from a quote takes each line's tax from the quote.
    const quoteTaxes = await quoteLineTaxes(tx, companyId, orderId);

    // --- build invoice lines from order items ---
    const lineRows: any[] = items.map((it: any, idx: number) => {
      const quantity = Number(it.quantity ?? 1);
      const unitPriceMinor = pickMinor(it.unitPriceMinor, it.unitPrice);
      const discountMinor = 0;
      const lineNetMinor = unitPriceMinor * quantity - discountMinor;

      return {
        companyId,
        invoiceId: inv.id,
        orderId,
        position: idx,
        productId: it.productId ?? null,
        variantId: it.variantId ?? null,
        // A bundle line names what was picked inside it.
        description: [it.name ?? 'Item', describeBundlePicks(it)]
          .filter(Boolean)
          .join(': '),
        quantity,
        unitPriceMinor,
        discountMinor,
        lineNetMinor,
        taxMinor: 0,
        lineTotalMinor: lineNetMinor,
        ...lineTaxFields(quoteTaxes?.forVariant(it.variantId)),
        taxExempt: false,
        taxExemptReason: null,
        meta: {
          source: 'order',
          orderItemId: it.id ?? null,
          sku: it.sku ?? null,
          attributes: it.attributes ?? null,
        },
      };
    });

    // --- add POS custom items as lines too ---
    for (const ci of customItems as any[]) {
      const quantity = Number(ci.quantity ?? 1);
      const unitPriceMinor = pickMinor(ci.unitPriceMinor, ci.unitPrice);
      const lineNetMinor = unitPriceMinor * quantity;

      lineRows.push({
        companyId,
        invoiceId: inv.id,
        orderId,
        position: lineRows.length,
        productId: null,
        variantId: null,
        description: ci.name ?? 'Custom item',
        quantity,
        unitPriceMinor,
        discountMinor: 0,
        lineNetMinor,
        taxMinor: 0,
        lineTotalMinor: lineNetMinor,
        ...lineTaxFields(quoteTaxes?.forCustom(ci.name)),
        taxExempt: false,
        taxExemptReason: null,
        meta: {
          source: 'custom',
          orderCustomItemId: ci.id ?? null,
          note: ci.note ?? null,
        },
      });
    }

    // --- add shipping as a line ---
    const shippingFeeMinor = Number((ord as any).shippingTotalMinor ?? 0);

    if (shippingFeeMinor > 0) {
      const shippingName =
        (ord as any).shippingMethodMeta?.rate?.name ??
        (ord as any).shippingMethod ??
        'Shipping';

      lineRows.push({
        companyId,
        invoiceId: inv.id,
        orderId,
        position: lineRows.length,
        productId: null,
        variantId: null,
        description: shippingName,
        quantity: 1,
        unitPriceMinor: shippingFeeMinor,
        discountMinor: 0,
        lineNetMinor: shippingFeeMinor,
        taxMinor: 0,
        lineTotalMinor: shippingFeeMinor,
        taxId: null,
        taxName: null,
        taxRateBps: 0,
        taxInclusive: false,
        taxExempt: false,
        taxExemptReason: null,
        meta: {
          kind: 'shipping',
          source: 'order',
          fulfillmentType: (ord as any).fulfillmentType ?? 'delivery',
          method: (ord as any).shippingMethod ?? null,
          rateSnapshot: (ord as any).shippingMethodMeta ?? null,
        },
      });
    }

    await tx.insert(invoiceLines).values(lineRows).execute();
    await this.recalculateDraftTotals(companyId, inv.id, { tx });

    return inv;
  }

  // The customer id, or null when that customer no longer exists — production
  // has orders pointing at deleted customer rows (see createDraftFromOrder).
  private async existingCustomerIdTx(
    tx: TxOrDb,
    companyId: string,
    customerId: string | null,
  ): Promise<string | null> {
    if (!customerId) return null;
    const [row] = await tx
      .select({ id: customers.id })
      .from(customers)
      .where(
        and(eq(customers.id, customerId), eq(customers.companyId, companyId)),
      )
      .limit(1)
      .execute();
    return row?.id ?? null;
  }

  // Who an invoice bills: its order's current customer, else its own link.
  private async currentCustomerIdTx(
    tx: TxOrDb,
    companyId: string,
    ref: { orderId: string | null; customerId: string | null },
  ): Promise<string | null> {
    let customerId = ref.customerId;
    if (ref.orderId) {
      const [ord] = await tx
        .select({ customerId: orders.customerId })
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, ref.orderId)))
        .limit(1)
        .execute();
      customerId = ord?.customerId ?? customerId;
    }
    return this.existingCustomerIdTx(tx, companyId, customerId);
  }

  // The Bill To block for a customer (see loadCustomerBillTo).
  private buildCustomerSnapshotTx(
    tx: TxOrDb,
    companyId: string,
    customerId: string,
  ): Promise<InvoiceCustomerSnapshot | null> {
    return loadCustomerBillTo(tx, companyId, customerId);
  }

  /**
   * Bills an invoice that has gone out to its order's current customer, in
   * place. Its number, status, lines and payments stay as they are, so
   * nothing needs reissuing, and the next PDF prints the new Bill To.
   */
  async rebillToOrderCustomer(companyId: string, invoiceId: string) {
    const [invoice] = await this.db
      .select({
        orderId: invoices.orderId,
        customerId: invoices.customerId,
      })
      .from(invoices)
      .where(and(eq(invoices.companyId, companyId), eq(invoices.id, invoiceId)))
      .limit(1)
      .execute();

    if (!invoice) throw new NotFoundException('Invoice not found');

    const customerId = await this.currentCustomerIdTx(this.db, companyId, {
      orderId: invoice.orderId ?? null,
      customerId: invoice.customerId ?? null,
    });
    if (!customerId) return;

    const customerSnapshot = await this.buildCustomerSnapshotTx(
      this.db,
      companyId,
      customerId,
    );

    await this.db
      .update(invoices)
      .set({ customerId, customerSnapshot, updatedAt: new Date() })
      .where(and(eq(invoices.companyId, companyId), eq(invoices.id, invoiceId)))
      .execute();
  }

  async syncFromOrder(
    orderId: string,
    companyId: string,
    ctx?: { tx?: TxOrDb },
  ) {
    const tx = ctx?.tx ?? this.db;

    const [invoice] = await tx
      .select()
      .from(invoices)
      .where(
        and(
          eq(invoices.companyId, companyId),
          eq(invoices.orderId, orderId),
          eq(invoices.type, 'invoice'),
          eq(invoices.status, 'draft'),
        ),
      )
      .execute();

    if (!invoice) return null;

    const [ord] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.companyId, companyId), eq(orders.id, orderId)))
      .execute();

    if (!ord) return null;

    const orderDiscountMinor =
      Number((ord as any)?.discountTotalMinor ?? 0) > 0
        ? Number((ord as any).discountTotalMinor)
        : Math.round(Number((ord as any)?.discountTotal ?? 0) * 100);

    const shippingFeeMinor =
      Number((ord as any)?.shippingTotalMinor ?? 0) > 0
        ? Number((ord as any).shippingTotalMinor)
        : Math.round(Number((ord as any)?.shippingTotal ?? 0) * 100);

    const shippingName =
      (ord as any)?.shippingMethodMeta?.rate?.name ??
      (ord as any)?.shippingMethod ??
      'Shipping';

    // A draft bills whoever the order's customer is now, including one
    // attached on the order page after the invoice was created. A snapshot
    // taken for a previous customer is dropped so issuing rebuilds it.
    const customerId = await this.existingCustomerIdTx(
      tx,
      companyId,
      (ord as any).customerId ?? null,
    );
    const customerChanged =
      !!customerId && customerId !== (invoice.customerId ?? null);

    // ✅ Update discount (and customer) on invoice
    await tx
      .update(invoices)
      .set({
        discountMinor: orderDiscountMinor,
        ...(customerChanged ? { customerId, customerSnapshot: null } : {}),
        updatedAt: new Date(),
      })
      .where(eq(invoices.id, invoice.id))
      .execute();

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

    // POS custom items (delivery fees, one-off charges) live in their own
    // table, not order_items — resync must still bill them, or a re-synced
    // invoice silently drops a cashier's custom line.
    const customItems = await tx
      .select()
      .from(orderCustomItems)
      .where(
        and(
          eq(orderCustomItems.companyId, companyId),
          eq(orderCustomItems.orderId, orderId),
        ),
      )
      .execute();

    // ✅ Delete ALL lines first — eliminates any position conflicts
    await tx
      .delete(invoiceLines)
      .where(
        and(
          eq(invoiceLines.companyId, companyId),
          eq(invoiceLines.invoiceId, invoice.id),
        ),
      )
      .execute();

    if (!items.length && !customItems.length && shippingFeeMinor === 0) {
      await tx
        .update(invoices)
        .set({
          subtotalMinor: 0,
          discountMinor: orderDiscountMinor,
          taxMinor: 0,
          totalMinor: 0,
          balanceMinor: 0,
          updatedAt: new Date(),
        })
        .where(eq(invoices.id, invoice.id))
        .execute();

      return invoice;
    }

    const parseNumeric = (v: any) =>
      Number(typeof v === 'string' ? v : (v ?? 0));
    const toMinorFromMajor = (major: any) =>
      Math.round(parseNumeric(major) * 100);
    const pickMinor = (minor: any, major: any) => {
      const m = Number(minor ?? 0);
      if (m > 0) return m;
      return toMinorFromMajor(major);
    };

    // Order items can reference a product/variant that's since been hard
    // deleted (e.g. a product option regenerated its variants under a new
    // set of ids) — inserting the FK as-is would crash the whole sync.
    // The line already carries its own name/sku snapshot, so it's safe to
    // just drop the dangling reference rather than fail the invoice.
    const variantIds = Array.from(
      new Set(items.map((i: any) => i.variantId).filter(Boolean)),
    );
    const productIds = Array.from(
      new Set(items.map((i: any) => i.productId).filter(Boolean)),
    );

    const [existingVariantRows, existingProductRows] = await Promise.all([
      variantIds.length
        ? tx
            .select({ id: productVariants.id })
            .from(productVariants)
            .where(inArray(productVariants.id, variantIds))
            .execute()
        : Promise.resolve([]),
      productIds.length
        ? tx
            .select({ id: products.id })
            .from(products)
            .where(inArray(products.id, productIds))
            .execute()
        : Promise.resolve([]),
    ]);

    const existingVariantIds = new Set(existingVariantRows.map((r) => r.id));
    const existingProductIds = new Set(existingProductRows.map((r) => r.id));

    // An order made from a quote takes each line's tax from the quote.
    const quoteTaxes = await quoteLineTaxes(tx, companyId, orderId);

    // ✅ Build all lines with sequential positions from 0
    const lineRows: any[] = items.map((item: any, idx: number) => {
      const quantity = Number(item.quantity ?? 1);
      const unitPriceMinor = pickMinor(item.unitPriceMinor, item.unitPrice);
      const lineNetMinor = unitPriceMinor * quantity;

      const safeVariantId =
        item.variantId && existingVariantIds.has(item.variantId)
          ? item.variantId
          : null;
      const safeProductId =
        item.productId && existingProductIds.has(item.productId)
          ? item.productId
          : null;

      return {
        companyId,
        invoiceId: invoice.id,
        orderId,
        position: idx, // ✅ 0-based, clean sequence
        productId: safeProductId,
        variantId: safeVariantId,
        // A bundle line names what was picked inside it.
        description: [item.name ?? 'Item', describeBundlePicks(item)]
          .filter(Boolean)
          .join(': '),
        quantity,
        unitPriceMinor,
        discountMinor: 0,
        lineNetMinor,
        taxMinor: 0,
        lineTotalMinor: lineNetMinor,
        ...lineTaxFields(quoteTaxes?.forVariant(item.variantId)),
        taxExempt: false,
        taxExemptReason: null,
        meta: {
          source: 'order',
          orderItemId: item.id ?? null,
          sku: item.sku ?? null,
          attributes: item.attributes ?? null,
        },
      };
    });

    // ✅ Append POS custom items right after the regular item lines
    for (const ci of customItems as any[]) {
      const quantity = Number(ci.quantity ?? 1);
      const unitPriceMinor = pickMinor(ci.unitPriceMinor, ci.unitPrice);
      const lineNetMinor = unitPriceMinor * quantity;

      lineRows.push({
        companyId,
        invoiceId: invoice.id,
        orderId,
        position: lineRows.length,
        productId: null,
        variantId: null,
        description: ci.name ?? 'Custom item',
        quantity,
        unitPriceMinor,
        discountMinor: 0,
        lineNetMinor,
        taxMinor: 0,
        lineTotalMinor: lineNetMinor,
        ...lineTaxFields(quoteTaxes?.forCustom(ci.name)),
        taxExempt: false,
        taxExemptReason: null,
        meta: {
          source: 'custom',
          orderCustomItemId: ci.id ?? null,
          note: ci.note ?? null,
        },
      });
    }

    // ✅ Append shipping line in the same insert batch
    if (shippingFeeMinor > 0) {
      lineRows.push({
        companyId,
        invoiceId: invoice.id,
        orderId,
        position: lineRows.length, // ✅ always after item + custom lines
        productId: null,
        variantId: null,
        description: shippingName,
        quantity: 1,
        unitPriceMinor: shippingFeeMinor,
        discountMinor: 0,
        lineNetMinor: shippingFeeMinor,
        taxMinor: 0,
        lineTotalMinor: shippingFeeMinor,
        taxId: null,
        taxName: null,
        taxRateBps: 0,
        taxInclusive: false,
        taxExempt: false,
        taxExemptReason: null,
        meta: {
          kind: 'shipping',
          source: 'order',
          fulfillmentType: (ord as any)?.fulfillmentType ?? 'delivery',
          method: (ord as any)?.shippingMethod ?? null,
          rateSnapshot: (ord as any)?.shippingMethodMeta ?? null,
        },
      });
    }

    if (lineRows.length) {
      await tx
        .insert(invoiceLines)
        .values(lineRows as any)
        .execute();
    }

    await this.recalculateDraftTotals(companyId, invoice.id, { tx });

    return invoice;
  }

  async recalculateDraftTotals(
    companyId: string,
    invoiceId: string,
    ctx?: { tx?: TxOrDb },
  ) {
    const tx = ctx?.tx ?? this.db;

    const [inv] = await tx
      .select()
      .from(invoices)
      .where(and(eq(invoices.companyId, companyId), eq(invoices.id, invoiceId)))
      .execute();

    if (!inv) throw new NotFoundException('Invoice not found');
    if (inv.status !== 'draft') return inv;

    const orderDiscountMinor = Number(inv.discountMinor ?? 0);

    const lines = await tx
      .select()
      .from(invoiceLines)
      .where(
        and(
          eq(invoiceLines.companyId, companyId),
          eq(invoiceLines.invoiceId, invoiceId),
        ),
      )
      .execute();

    if (!lines.length) throw new BadRequestException('Invoice has no lines');

    // Load referenced taxes
    const taxIds = Array.from(
      new Set(lines.map((l: any) => l.taxId).filter(Boolean)),
    ) as string[];
    const taxMap = new Map<string, any>();

    if (taxIds.length) {
      const taxRows = await tx
        .select()
        .from(taxes)
        .where(and(eq(taxes.companyId, companyId), inArray(taxes.id, taxIds)))
        .execute();

      for (const t of taxRows) taxMap.set(t.id, t);
    }

    // Update each line computed fields
    // Shipping lines (meta.kind === 'shipping') are never taxed
    for (const l of lines as any[]) {
      const isShipping = l.meta?.kind === 'shipping';
      const t = !isShipping && l.taxId ? taxMap.get(l.taxId) : null;

      const calc = this.totals.calcLine({
        quantity: Number(l.quantity),
        unitPriceMinor: Number(l.unitPriceMinor),
        tax: {
          taxId: isShipping ? null : (l.taxId ?? null),
          taxName: isShipping ? null : (t?.name ?? l.taxName ?? null),
          taxRateBps: isShipping ? 0 : Number(t?.rateBps ?? l.taxRateBps ?? 0),
          taxInclusive: isShipping
            ? false
            : Boolean(t?.isInclusive ?? l.taxInclusive ?? false),
          taxExempt: isShipping ? true : Boolean(l.taxExempt ?? false),
        },
      });

      await tx
        .update(invoiceLines)
        .set({
          lineNetMinor: calc.lineNetMinor,
          taxMinor: calc.taxMinor,
          lineTotalMinor: calc.lineTotalMinor,
          taxName: isShipping ? null : (t?.name ?? l.taxName ?? null),
          taxRateBps: isShipping ? 0 : Number(t?.rateBps ?? l.taxRateBps ?? 0),
          taxInclusive: isShipping
            ? false
            : Boolean(t?.isInclusive ?? l.taxInclusive ?? false),
        })
        .where(eq(invoiceLines.id, l.id))
        .execute();
    }

    // Recompute totals from stored line results
    const fresh = await tx
      .select()
      .from(invoiceLines)
      .where(
        and(
          eq(invoiceLines.companyId, companyId),
          eq(invoiceLines.invoiceId, invoiceId),
        ),
      )
      .execute();

    // ✅ Separate taxable lines from shipping lines for correct totals
    const taxableLines = (fresh as any[]).filter(
      (l) => l.meta?.kind !== 'shipping',
    );
    const shippingLines = (fresh as any[]).filter(
      (l) => l.meta?.kind === 'shipping',
    );

    // Shipping total — no tax
    const shippingMinor = shippingLines.reduce(
      (sum, l) => sum + Number(l.lineTotalMinor ?? 0),
      0,
    );

    const {
      subtotalMinor,
      taxMinor,
      totalMinor: totalAfterDiscount,
    } = this.totals.calcDiscountedTotals(
      taxableLines.map((l) => ({
        quantity: Number(l.quantity),
        unitPriceMinor: Number(l.unitPriceMinor),
        tax: {
          taxRateBps: Number(l.taxRateBps ?? 0),
          taxInclusive: Boolean(l.taxInclusive),
          taxExempt: Boolean(l.taxExempt),
        },
      })),
      orderDiscountMinor,
      shippingMinor,
    );

    const paidMinor = Number(inv.paidMinor ?? 0);
    const balanceMinor = totalAfterDiscount - paidMinor;

    const [updated] = await tx
      .update(invoices)
      .set({
        subtotalMinor,
        taxMinor,
        discountMinor: orderDiscountMinor,
        totalMinor: totalAfterDiscount,
        paidMinor,
        balanceMinor: Math.max(balanceMinor, 0),
        updatedAt: new Date(),
      })
      .where(eq(invoices.id, invoiceId))
      .returning()
      .execute();

    return updated;
  }

  /**
   * ISSUE invoice: numbering + snapshots + freeze tax + totals.
   * This must be transaction-safe & race-safe.
   *
   * NOTE: tx-aware: you can pass ctx.tx from PaymentsService.
   */
  async issueInvoice(
    invoiceId: string,
    dto: any,
    companyId: string,
    userId?: string,
    ctx?: { tx?: TxOrDb },
    opts?: {
      zohoCustomer?: {
        email: string;
        name?: string | null;
        companyName?: string | null;
      };
      actor?: any;
      ip?: string;
      autoSyncZoho?: boolean;
    },
  ) {
    const outerTx = ctx?.tx;
    const autoSyncZoho = opts?.autoSyncZoho ?? true;

    const firstRow = <T = any>(res: any): T | null =>
      (res?.rows?.[0] as T) ?? (res?.[0] as T) ?? null;

    const toDateOrNull = (v: any): Date | null => {
      if (v == null) return null;
      if (v instanceof Date) return v;
      const d = new Date(v);
      if (Number.isNaN(d.getTime())) {
        throw new BadRequestException(`Invalid date value: ${String(v)}`);
      }
      return d;
    };

    const run = async (tx: TxOrDb) => {
      const invRes = await tx.execute(
        sql`
        SELECT * FROM invoices
        WHERE id = ${invoiceId} AND company_id = ${companyId}
        FOR UPDATE
      ` as any,
      );
      const inv = firstRow<any>(invRes);

      if (!inv) throw new NotFoundException('Invoice not found');
      if (inv.status !== 'draft') return inv;

      const lines = await tx
        .select()
        .from(invoiceLines)
        .where(
          and(
            eq(invoiceLines.companyId, companyId),
            eq(invoiceLines.invoiceId, invoiceId),
          ),
        )
        .execute();

      if (!lines.length) throw new BadRequestException('Invoice has no lines');

      const storeId = dto.storeId ?? inv.store_id ?? null;
      const year = new Date().getUTCFullYear();
      const requestedSeriesName = (dto.seriesName ?? 'Default').trim();

      // ✅ Preserve existing number if already assigned — never burn a new sequence slot
      const existingNumber: string | null = inv.number ?? null;
      const existingSeriesId: string | null =
        inv.series_id ?? inv.seriesId ?? null;

      let number: string;
      let seriesIdToSet: string;

      if (existingNumber && existingSeriesId) {
        // Re-issuing a previously issued invoice — reuse the same number
        number = existingNumber;
        seriesIdToSet = existingSeriesId;
      } else {
        // Fresh invoice — consume next number from series
        const seriesRes = await tx.execute(
          sql`
          SELECT *
          FROM invoice_series
          WHERE company_id = ${companyId}
            AND (store_id IS NULL OR store_id = ${storeId})
            AND lower(trim(name)) = lower(trim(${requestedSeriesName}))
            AND (year IS NULL OR year = ${year})
          ORDER BY store_id DESC NULLS LAST
          LIMIT 1
          FOR UPDATE
        ` as any,
        );

        const series = firstRow<any>(seriesRes);

        if (!series) {
          throw new BadRequestException(
            `Invoice series not found for company=${companyId}, store=${storeId ?? 'NULL'}, name=${requestedSeriesName}, year=${year}. Create invoice_series first.`,
          );
        }

        const nextNumber = Number(series.next_number);
        number = this.formatInvoiceNumber(series.prefix, nextNumber);
        seriesIdToSet = series.id;

        await tx.execute(
          sql`
          UPDATE invoice_series
          SET next_number = next_number + 1,
              updated_at = NOW()
          WHERE id = ${series.id}
        ` as any,
        );
      }

      // Supplier snapshot — prefer store-level branding, fall back to company default
      const brandingRows = await tx
        .select()
        .from(invoiceBranding)
        .where(
          and(
            eq(invoiceBranding.companyId, companyId),
            storeId
              ? sql`(${invoiceBranding.storeId} = ${storeId} OR ${invoiceBranding.storeId} IS NULL)`
              : sql`${invoiceBranding.storeId} IS NULL`,
          ),
        )
        .orderBy(sql`${invoiceBranding.storeId} IS NULL ASC`)
        .execute();

      const branding = brandingRows[0];

      // Reads bank_accounts, the single record of a merchant's bank
      // details: the picked account, else the store's own, else a
      // company-wide one (see resolveInvoiceBankAccount).
      const chosenBankAccount = await resolveInvoiceBankAccount(tx, {
        companyId,
        storeId,
        bankAccountId: dto?.bankAccountId,
      });

      const supplierSnapshot = {
        name: branding?.supplierName ?? 'Your Company',
        address: branding?.supplierAddress ?? '',
        email: branding?.supplierEmail ?? '',
        phone: branding?.supplierPhone ?? '',
        taxId: chosenBankAccount?.tin ?? branding?.supplierTaxId ?? '',
        bankDetails: chosenBankAccount
          ? {
              label: chosenBankAccount.label,
              bankName: chosenBankAccount.bankName,
              accountName: chosenBankAccount.accountName,
              accountNumber: chosenBankAccount.accountNumber,
              // A UK customer can't pay from an account number alone.
              sortCode: chosenBankAccount.sortCode ?? null,
              tin: chosenBankAccount.tin ?? null,
            }
          : (branding?.bankDetails ?? null),
        footerNote: branding?.footerNote ?? null,
      };

      // ✅ Customer snapshot — the order's current customer, else the invoice's own link
      let customerSnapshot = inv.customer_snapshot ?? null;

      if (!customerSnapshot) {
        const customerId = await this.currentCustomerIdTx(tx, companyId, {
          orderId: inv.order_id ?? null,
          customerId: inv.customer_id ?? null,
        });
        customerSnapshot = customerId
          ? await this.buildCustomerSnapshotTx(tx, companyId, customerId)
          : null;
      }

      // ✅ Normalise existing snapshot to always have all fields
      if (customerSnapshot) {
        customerSnapshot = {
          name: customerSnapshot.name ?? 'Customer',
          attention: customerSnapshot.attention ?? '',
          email: customerSnapshot.email ?? '',
          phone: customerSnapshot.phone ?? '',
          taxId: customerSnapshot.taxId ?? '',
          companyName: customerSnapshot.companyName ?? '',
          address: customerSnapshot.address ?? '',
        };
      }

      // Final fallback
      customerSnapshot = customerSnapshot ?? {
        name: 'Customer',
        attention: '',
        email: '',
        phone: '',
        taxId: '',
        companyName: '',
        address: '',
      };

      // Freeze tax snapshots on lines
      const taxIds = Array.from(
        new Set((lines as any[]).map((l) => l.taxId).filter(Boolean)),
      ) as string[];
      const taxMap = new Map<string, any>();

      if (taxIds.length) {
        const taxRows = await tx
          .select()
          .from(taxes)
          .where(and(eq(taxes.companyId, companyId), inArray(taxes.id, taxIds)))
          .execute();
        for (const t of taxRows) taxMap.set((t as any).id, t);
      }

      for (const l of lines as any[]) {
        const isShipping = l.meta?.kind === 'shipping';
        const t = !isShipping && l.taxId ? taxMap.get(l.taxId) : null;

        const taxRateBps = isShipping
          ? 0
          : l.taxExempt
            ? 0
            : Number(t?.rateBps ?? l.taxRateBps ?? 0);
        const taxInclusive = isShipping
          ? false
          : Boolean(t?.isInclusive ?? l.taxInclusive ?? false);
        const taxName = isShipping ? null : (t?.name ?? l.taxName ?? null);

        const calc = this.totals.calcLine({
          quantity: Number(l.quantity),
          unitPriceMinor: Number(l.unitPriceMinor),
          tax: {
            taxId: isShipping ? null : (l.taxId ?? null),
            taxName,
            taxRateBps,
            taxInclusive,
            taxExempt: isShipping ? true : Boolean(l.taxExempt),
          },
        });

        await tx
          .update(invoiceLines)
          .set({
            lineNetMinor: calc.lineNetMinor,
            taxMinor: calc.taxMinor,
            lineTotalMinor: calc.lineTotalMinor,
            taxName,
            taxRateBps,
            taxInclusive,
          })
          .where(eq(invoiceLines.id, l.id))
          .execute();
      }

      const frozenLines = await tx
        .select()
        .from(invoiceLines)
        .where(
          and(
            eq(invoiceLines.companyId, companyId),
            eq(invoiceLines.invoiceId, invoiceId),
          ),
        )
        .execute();

      // ✅ Separate taxable lines from shipping lines
      const taxableLines = (frozenLines as any[]).filter(
        (l) => l.meta?.kind !== 'shipping',
      );
      const shippingLines = (frozenLines as any[]).filter(
        (l) => l.meta?.kind === 'shipping',
      );

      const taxableTotals = this.totals.calcInvoice(
        taxableLines.map((l) => ({
          quantity: Number(l.quantity),
          unitPriceMinor: Number(l.unitPriceMinor),
          tax: {
            taxRateBps: Number(l.taxRateBps ?? 0),
            taxInclusive: Boolean(l.taxInclusive),
            taxExempt: Boolean(l.taxExempt),
          },
        })),
      );

      const shippingMinor = shippingLines.reduce(
        (sum, l) => sum + Number(l.lineTotalMinor ?? 0),
        0,
      );

      // ✅ Apply discount only to taxable subtotal, not shipping
      const orderDiscountMinor = Number(
        inv.discount_minor ?? inv.discountMinor ?? 0,
      );
      const taxableBase = Math.max(
        taxableTotals.subtotalMinor - orderDiscountMinor,
        0,
      );
      const discountRatio =
        taxableTotals.subtotalMinor > 0
          ? taxableBase / taxableTotals.subtotalMinor
          : 1;
      const taxAfterDiscount = Math.round(
        taxableTotals.taxMinor * discountRatio,
      );

      const subtotalMinor = taxableTotals.subtotalMinor + shippingMinor;
      const taxMinor = taxAfterDiscount;
      const totalMinor = Math.max(
        taxableBase + taxAfterDiscount + shippingMinor,
        0,
      );

      const issuedAt = new Date();
      const dueAt = toDateOrNull(dto.dueAt ?? inv.due_at ?? null);

      const paidMinor = Number(inv.paid_minor ?? 0);
      const balanceMinor = totalMinor - paidMinor;

      const updatedRows = await tx
        .update(invoices)
        .set({
          status:
            paidMinor > 0
              ? paidMinor >= totalMinor
                ? 'paid'
                : 'partially_paid'
              : 'issued',
          seriesId: seriesIdToSet, // ✅ uses preserved or newly assigned series
          number, // ✅ uses preserved or newly assigned number
          issuedAt,
          dueAt,
          subtotalMinor,
          taxMinor,
          discountMinor: orderDiscountMinor,
          totalMinor,
          paidMinor,
          balanceMinor: Math.max(balanceMinor, 0),
          supplierSnapshot,
          customerSnapshot,
          lockedAt: issuedAt,
          updatedAt: new Date(),
        })
        .where(eq(invoices.id, invoiceId))
        .returning()
        .execute();

      const updatedRow = updatedRows[0];

      // Payments already on the order (a transfer confirmed on it, a card
      // payment at checkout) pay the invoice now, so the same money isn't
      // recorded again on it.
      const fromOrder = updatedRow
        ? await applyOrderPaymentsToInvoiceTx(tx, {
            companyId,
            invoiceId,
            userId: userId ?? null,
          })
        : { appliedMinor: 0 };
      const updated =
        fromOrder.appliedMinor > 0
          ? ((
              await tx
                .select()
                .from(invoices)
                .where(eq(invoices.id, invoiceId))
                .execute()
            )[0] ?? updatedRow)
          : updatedRow;

      if (userId && updated) {
        await this.auditService.logAction({
          action: 'issue',
          entity: 'invoice',
          entityId: updated.id,
          userId: userId,
          details: existingNumber
            ? 'Re-issued invoice (number preserved)'
            : 'Issued invoice',
          changes: {
            companyId,
            invoiceId: updated.id,
            number,
            seriesId: seriesIdToSet,
            numberPreserved: !!existingNumber,
            issuedAt: issuedAt.toISOString(),
            dueAt: dueAt ? dueAt.toISOString() : null,
            totals: { subtotalMinor, taxMinor, totalMinor },
            paidFromOrderPaymentsMinor: fromOrder.appliedMinor,
          },
        });
      }

      return updated;
    };

    const issued = outerTx
      ? await run(outerTx)
      : await this.db.transaction(async (tx: TxOrDb) => run(tx));

    await this.cache.bumpCompanyVersion(companyId);

    if (!outerTx && autoSyncZoho) {
      try {
        const storeId = issued.storeId ?? issued.store_id ?? null;
        const zohoActive = storeId
          ? await this.zohoService.isEnabled(companyId, storeId)
          : false;

        if (zohoActive) {
          await this.zohoInvoices.syncInvoiceToZoho(
            companyId,
            issued.id,
            opts?.actor,
            opts?.ip,
            {
              customer: opts?.zohoCustomer,
              softFailMissingCustomer: true,
            } as any,
          );
          await this.cache.bumpCompanyVersion(companyId);
        }
      } catch (e) {
        console.error('Error syncing issued invoice to Zoho:', e);
      }
    }

    return issued;
  }

  async getInvoiceWithLines(companyId: string, invoiceId: string) {
    const [inv] = await this.db
      .select()
      .from(invoices)
      .where(and(eq(invoices.companyId, companyId), eq(invoices.id, invoiceId)))
      .execute();

    if (!inv) throw new NotFoundException('Invoice not found');

    const lines = await this.db
      .select()
      .from(invoiceLines)
      .where(
        and(
          eq(invoiceLines.companyId, companyId),
          eq(invoiceLines.invoiceId, invoiceId),
        ),
      )
      .execute();

    // A draft's Bill To is only frozen when it is issued. Until then, show
    // the one issuing would print, so the draft names its customer.
    if (inv.status === 'draft' && !inv.customerSnapshot) {
      const customerId = await this.currentCustomerIdTx(this.db, companyId, {
        orderId: inv.orderId ?? null,
        customerId: inv.customerId ?? null,
      });
      const preview = customerId
        ? await this.buildCustomerSnapshotTx(this.db, companyId, customerId)
        : null;
      return { invoice: { ...inv, customerSnapshot: preview }, lines };
    }

    // A credit note names the invoice it credits; an invoice lists the
    // credit notes against it (returns and refunds; it's never edited).
    const [credited] = inv.creditedInvoiceId
      ? await this.db
          .select({ id: invoices.id, number: invoices.number })
          .from(invoices)
          .where(
            and(
              eq(invoices.companyId, companyId),
              eq(invoices.id, inv.creditedInvoiceId),
            ),
          )
          .execute()
      : [];
    const creditNotes =
      inv.type === 'invoice'
        ? await this.db
            .select({
              id: invoices.id,
              number: invoices.number,
              totalMinor: invoices.totalMinor,
              issuedAt: invoices.issuedAt,
            })
            .from(invoices)
            .where(
              and(
                eq(invoices.companyId, companyId),
                eq(invoices.creditedInvoiceId, inv.id),
                eq(invoices.type, 'credit_note'),
              ),
            )
            .orderBy(invoices.issuedAt)
            .execute()
        : [];

    return {
      invoice: inv,
      lines,
      creditedInvoice: credited ?? null,
      creditNotes,
    };
  }

  // Covers any "how many invoices are paid/unpaid/draft/void" style question
  // with one query: a count + outstanding balance per real invoice status,
  // plus an "unpaid" rollup (issued + partially_paid — an outstanding
  // balance still owed by the customer; draft/void are never real
  // receivables) so the common case doesn't need the caller to add up
  // statuses itself.
  //
  // "overdue" is not a stored status — Postgres only has draft/issued/
  // partially_paid/paid/void — so it's split out here as a computed
  // sub-bucket of "issued"/"partially_paid" rows whose dueAt has passed,
  // rather than a groupBy key.
  async getInvoiceStatusSummary(
    companyId: string,
    opts?: { storeId?: string },
  ) {
    const whereClauses: any[] = [eq(invoices.companyId, companyId)];

    if (opts?.storeId) {
      whereClauses.push(eq(invoices.storeId, opts.storeId));
    }

    const rows = await this.db
      .select({
        status: invoices.status,
        count: sql<number>`cast(count(*) as int)`,
        balanceMinor: sql<number>`cast(coalesce(sum(${invoices.balanceMinor}), 0) as bigint)`,
      })
      .from(invoices)
      .where(and(...whereClauses))
      .groupBy(invoices.status)
      .execute();

    const byStatus: Record<
      string,
      { count: number; outstandingBalanceMinor: number }
    > = {};
    for (const row of rows) {
      byStatus[row.status] = {
        count: Number(row.count ?? 0),
        outstandingBalanceMinor: Number(row.balanceMinor ?? 0),
      };
    }

    const unpaidStatuses = ['issued', 'partially_paid'];
    const unpaid = unpaidStatuses.reduce(
      (acc, status) => {
        const s = byStatus[status];
        return {
          count: acc.count + (s?.count ?? 0),
          outstandingBalanceMinor:
            acc.outstandingBalanceMinor + (s?.outstandingBalanceMinor ?? 0),
        };
      },
      { count: 0, outstandingBalanceMinor: 0 },
    );

    // Mutually exclusive per-invoice buckets (an invoice counts in exactly
    // one), so an "Outstanding" + "Partially paid" + "Overdue" trio of cards
    // sums to "everything owed" without double-counting the same invoice
    // in more than one card:
    //   - overdue:     issued/partially_paid AND past (effective) due date
    //   - outstanding: issued, NOT past due (pure "awaiting first payment")
    //   - partiallyPaid: partially_paid, NOT past due
    //
    // Many invoices never get an explicit dueAt. When no due date was set,
    // the invoice is treated as due immediately on issue (net-0) rather
    // than getting a grace period — an invoice with no issuedAt either
    // (still a draft) can't be overdue at all.
    const effectiveDueAt = sql`coalesce(${invoices.dueAt}, ${invoices.issuedAt})`;
    const notOverdueClause = sql`(${effectiveDueAt} is null or ${effectiveDueAt} >= now())`;

    const [overdueRow] = await this.db
      .select({
        count: sql<number>`cast(count(*) as int)`,
        balanceMinor: sql<number>`cast(coalesce(sum(${invoices.balanceMinor}), 0) as bigint)`,
      })
      .from(invoices)
      .where(
        and(
          ...whereClauses,
          inArray(invoices.status, unpaidStatuses as any),
          isNotNull(sql`(${effectiveDueAt})`),
          lt(effectiveDueAt, sql`now()`),
        ),
      )
      .execute();

    const overdue = {
      count: Number(overdueRow?.count ?? 0),
      outstandingBalanceMinor: Number(overdueRow?.balanceMinor ?? 0),
    };

    const [outstandingRow] = await this.db
      .select({
        count: sql<number>`cast(count(*) as int)`,
        balanceMinor: sql<number>`cast(coalesce(sum(${invoices.balanceMinor}), 0) as bigint)`,
      })
      .from(invoices)
      .where(
        and(...whereClauses, eq(invoices.status, 'issued'), notOverdueClause),
      )
      .execute();

    const outstanding = {
      count: Number(outstandingRow?.count ?? 0),
      outstandingBalanceMinor: Number(outstandingRow?.balanceMinor ?? 0),
    };

    const [partiallyPaidRow] = await this.db
      .select({
        count: sql<number>`cast(count(*) as int)`,
        balanceMinor: sql<number>`cast(coalesce(sum(${invoices.balanceMinor}), 0) as bigint)`,
      })
      .from(invoices)
      .where(
        and(
          ...whereClauses,
          eq(invoices.status, 'partially_paid'),
          notOverdueClause,
        ),
      )
      .execute();

    const partiallyPaid = {
      count: Number(partiallyPaidRow?.count ?? 0),
      outstandingBalanceMinor: Number(partiallyPaidRow?.balanceMinor ?? 0),
    };

    return { byStatus, unpaid, overdue, outstanding, partiallyPaid };
  }

  async listInvoices(companyId: string, opts: ListInvoicesQueryInput) {
    const limit = Math.min(Number(opts?.limit ?? 50), 200);
    const offset = Math.max(Number(opts?.offset ?? 0), 0);

    const whereClauses: any[] = [eq(invoices.companyId, companyId)];

    if (opts?.storeId !== undefined) {
      whereClauses.push(
        opts.storeId === null
          ? isNull(invoices.storeId)
          : eq(invoices.storeId, opts.storeId),
      );
    }
    if (opts?.orderId) whereClauses.push(eq(invoices.orderId, opts.orderId));
    if (opts?.status)
      whereClauses.push(eq(invoices.status, opts.status as any));
    if (opts?.type) whereClauses.push(eq(invoices.type, opts.type as any));
    // An order's invoice, by default: its credit notes are asked for by
    // type. Clients that take "the order's invoice" from this list would
    // otherwise pick a newer credit note.
    else if (opts?.orderId) whereClauses.push(eq(invoices.type, 'invoice'));
    // The location dropdown: the invoice's order's location, else its
    // quote's. An invoice with neither shows only under All locations.
    if (opts?.locationId) {
      whereClauses.push(
        sql`coalesce(${orders.originInventoryLocationId}, (
          select q.location_id from quote_requests q
           where q.id = ${invoices.quoteRequestId}
        )) = ${opts.locationId}::uuid` as any,
      );
    }

    if (opts?.q && opts.q.trim()) {
      const q = `%${opts.q.trim()}%`;
      whereClauses.push(
        sql`(
        ${invoices.number} ILIKE ${q}
        OR ${invoices.meta}->>'orderNumber' ILIKE ${q}
        OR ${invoices.customerSnapshot}->>'name' ILIKE ${q}
        OR (${invoices.customerSnapshot} IS NULL AND ${customers.displayName} ILIKE ${q})
      )` as any,
      );
    }

    const where = and(...whereClauses);

    // Drafts have no frozen Bill To yet; the order's current customer (else
    // the invoice's own link) stands in for it, as on the invoice page.
    const orderJoin = and(
      eq(orders.id, invoices.orderId),
      eq(orders.companyId, invoices.companyId),
    );
    const customerJoin = and(
      eq(customers.companyId, invoices.companyId),
      eq(
        customers.id,
        sql`coalesce(${orders.customerId}, ${invoices.customerId})`,
      ),
    );
    const draftPreview = sql`case when ${invoices.status} = 'draft' and ${customers.id} is not null then jsonb_build_object(
      'name', coalesce(nullif(trim(${customers.displayName}), ''), 'Customer'),
      'email', coalesce(${customers.billingEmail}, ''),
      'phone', coalesce(${customers.phone}, ''),
      'companyName', coalesce(${customers.companyName}, '')
    ) end`;

    // Run rows + count in parallel
    const [rows, [{ count }]] = await Promise.all([
      this.db
        .select({
          id: invoices.id,
          type: invoices.type,
          number: invoices.number,
          status: invoices.status,
          currency: invoices.currency,
          subtotalMinor: invoices.subtotalMinor,
          taxMinor: invoices.taxMinor,
          totalMinor: invoices.totalMinor,
          paidMinor: invoices.paidMinor,
          balanceMinor: invoices.balanceMinor,
          orderId: invoices.orderId,
          storeId: invoices.storeId,
          issuedAt: invoices.issuedAt,
          dueAt: invoices.dueAt,
          createdAt: invoices.createdAt,
          updatedAt: invoices.updatedAt,
          meta: invoices.meta,
          customerSnapshot: sql<any>`coalesce(${invoices.customerSnapshot}, ${draftPreview})`,
          // The joined customer, so the list can link to them; null when
          // there's none or it has been deleted.
          customerId: customers.id,
        })
        .from(invoices)
        .leftJoin(orders, orderJoin)
        .leftJoin(customers, customerJoin)
        .where(where)
        .orderBy(sql`${invoices.createdAt} DESC` as any)
        .limit(limit)
        .offset(offset)
        .execute(),

      this.db
        .select({ count: sql<number>`cast(count(*) as int)` })
        .from(invoices)
        .leftJoin(orders, orderJoin)
        .leftJoin(customers, customerJoin)
        .where(where)
        .execute(),
    ]);

    return { rows, count, limit, offset };
  }

  async updateDraftLineAndRecalculate(
    companyId: string,
    invoiceId: string,
    lineId: string,
    dto: UpdateInvoiceLineInput,
    audit?: { userId?: string; ip?: string },
  ) {
    return this.db.transaction(async (tx) => {
      // 1) validate invoice exists + is draft
      const [inv] = await tx
        .select()
        .from(invoices)
        .where(
          and(eq(invoices.companyId, companyId), eq(invoices.id, invoiceId)),
        )
        .execute();

      if (!inv) throw new NotFoundException('Invoice not found');
      if (inv.status !== 'draft') {
        throw new BadRequestException('Only draft invoices can be edited');
      }

      // 2) validate line exists (belongs to invoice + company)
      const [line] = await tx
        .select()
        .from(invoiceLines)
        .where(
          and(
            eq(invoiceLines.companyId, companyId),
            eq(invoiceLines.invoiceId, invoiceId),
            eq(invoiceLines.id, lineId),
          ),
        )
        .execute();

      if (!line) throw new NotFoundException('Invoice line not found');

      // 3) normalize taxId if provided
      const taxIdProvided = dto.taxId !== undefined;
      const normalizedTaxId =
        dto.taxId === undefined || dto.taxId === null || dto.taxId === ''
          ? null
          : dto.taxId;

      // 4) validate tax if taxId included
      if (taxIdProvided && normalizedTaxId) {
        const [t] = await tx
          .select({ id: taxes.id })
          .from(taxes)
          .where(
            and(
              eq(taxes.companyId, companyId),
              eq(taxes.id, normalizedTaxId),
              eq(taxes.isActive, true),
            ),
          )
          .execute();

        if (!t) throw new BadRequestException('Tax not found or inactive');
      }

      // 5) update allowed fields
      // IMPORTANT: keep money fields as integers (minor)
      if (dto.unitPriceMinor !== undefined && dto.unitPriceMinor < 0) {
        throw new BadRequestException('unitPriceMinor cannot be negative');
      }
      if (dto.discountMinor !== undefined && dto.discountMinor < 0) {
        throw new BadRequestException('discountMinor cannot be negative');
      }
      if (dto.quantity !== undefined && dto.quantity <= 0) {
        throw new BadRequestException('quantity must be > 0');
      }

      const patch: any = {
        ...(dto.description !== undefined
          ? { description: dto.description }
          : {}),
        ...(dto.quantity !== undefined ? { quantity: dto.quantity } : {}),
        ...(dto.unitPriceMinor !== undefined
          ? { unitPriceMinor: dto.unitPriceMinor }
          : {}),
        ...(dto.discountMinor !== undefined
          ? { discountMinor: dto.discountMinor }
          : {}),

        // tax fields (only if passed)
        ...(taxIdProvided ? { taxId: normalizedTaxId } : {}),
        ...(dto.taxExempt !== undefined ? { taxExempt: dto.taxExempt } : {}),
        ...(dto.taxExemptReason !== undefined
          ? { taxExemptReason: dto.taxExemptReason }
          : {}),
      };

      // If tax changes or tax fields changed, clear snapshots so draft preview is consistent.
      const touchesTax =
        taxIdProvided ||
        dto.taxExempt !== undefined ||
        dto.taxExemptReason !== undefined;

      if (touchesTax) {
        patch.taxName = null;
        patch.taxRateBps = 0;
        patch.taxInclusive = false;
      }

      await tx
        .update(invoiceLines)
        .set(patch)
        .where(eq(invoiceLines.id, lineId))
        .execute();

      // 6) recalc totals in same tx
      await this.recalculateDraftTotals(companyId, invoiceId, { tx });

      // 7) audit
      if (audit?.userId) {
        await this.auditService.logAction({
          action: 'update',
          entity: 'invoice_line',
          entityId: lineId,
          userId: audit.userId,
          details: 'Updated draft invoice line and recalculated totals',
          ipAddress: audit.ip,
          changes: {
            companyId,
            invoiceId,
            lineId,
            patch,
          },
        });
      }

      // 8) return updated invoice + lines (UI-friendly)
      const [finalInv] = await tx
        .select()
        .from(invoices)
        .where(
          and(eq(invoices.companyId, companyId), eq(invoices.id, invoiceId)),
        )
        .execute();

      const finalLines = await tx
        .select()
        .from(invoiceLines)
        .where(
          and(
            eq(invoiceLines.companyId, companyId),
            eq(invoiceLines.invoiceId, invoiceId),
          ),
        )
        .execute();

      return { invoice: finalInv, lines: finalLines };
    });
  }

  private formatInvoiceNumber(prefix: string, n: number) {
    const padded = n.toString().padStart(6, '0');
    return `${prefix}${padded}`;
  }

  /**
   * The note printed under Notes on the invoice PDF, like a Zoho invoice's
   * customer notes. Unlike the draft's header it can change on an issued
   * or paid invoice too, since it moves no money; only a void invoice is
   * left as it is. Empty takes the note off, and the PDF falls back to the
   * store's note from Settings.
   */
  async updateInvoiceNotes(
    companyId: string,
    invoiceId: string,
    notes: unknown,
    audit?: { userId?: string; ip?: string },
  ) {
    const [inv] = await this.db
      .select({ id: invoices.id, status: invoices.status, meta: invoices.meta })
      .from(invoices)
      .where(and(eq(invoices.companyId, companyId), eq(invoices.id, invoiceId)))
      .execute();
    if (!inv) throw new NotFoundException('Invoice not found');
    if (inv.status === 'void') {
      throw new BadRequestException('A void invoice can no longer be changed');
    }

    const next = cleanInvoiceNotes(notes);
    if (next === invoiceNotes(inv.meta)) return { id: inv.id, notes: next };

    await this.db
      .update(invoices)
      .set({
        meta: withInvoiceNotes(inv.meta, next) as any,
        updatedAt: new Date(),
      })
      .where(and(eq(invoices.companyId, companyId), eq(invoices.id, invoiceId)))
      .execute();

    if (audit?.userId) {
      await this.auditService.logAction({
        action: 'update',
        entity: 'invoice',
        entityId: inv.id,
        userId: audit.userId,
        ipAddress: audit.ip,
        details: next ? 'Updated invoice notes' : 'Removed invoice notes',
        changes: { companyId, invoiceId: inv.id, notes: next },
      });
    }

    return { id: inv.id, notes: next };
  }

  async updateDraftInvoice(
    companyId: string,
    invoiceId: string,
    dto: any,
    audit?: { userId?: string; ip?: string },
    ctx?: { tx?: TxOrDb },
  ) {
    const tx = ctx?.tx ?? this.db;

    return (
      tx.transaction?.(async (trx: TxOrDb) => {
        const db = trx ?? tx;

        const [inv] = await db
          .select()
          .from(invoices)
          .where(
            and(eq(invoices.companyId, companyId), eq(invoices.id, invoiceId)),
          )
          .execute();

        if (!inv) throw new NotFoundException('Invoice not found');
        if (inv.status !== 'draft') {
          throw new BadRequestException('Only draft invoices can be edited');
        }

        // normalize ISO strings -> Date | null
        const toDateOrNull = (v: any) => {
          if (v === undefined) return undefined; // means "no change"
          if (v === null || v === '') return null;
          const d = new Date(v);
          if (Number.isNaN(d.getTime())) {
            throw new BadRequestException('Invalid date');
          }
          return d;
        };

        const patch: any = {
          ...(dto.storeId !== undefined ? { storeId: dto.storeId } : {}),
          ...(dto.notes !== undefined
            ? { meta: withInvoiceNotes(inv.meta, cleanInvoiceNotes(dto.notes)) }
            : {}),
          ...(dto.customerSnapshot !== undefined
            ? { customerSnapshot: dto.customerSnapshot }
            : {}),
          ...(dto.issuedAt !== undefined
            ? { issuedAt: toDateOrNull(dto.issuedAt) }
            : {}),
          ...(dto.dueAt !== undefined
            ? { dueAt: toDateOrNull(dto.dueAt) }
            : {}),
          updatedAt: new Date(),
        };

        const [updated] = await db
          .update(invoices)
          .set(patch)
          .where(
            and(eq(invoices.companyId, companyId), eq(invoices.id, invoiceId)),
          )
          .returning()
          .execute();

        if (audit?.userId) {
          await this.auditService.logAction({
            action: 'update',
            entity: 'invoice',
            entityId: updated.id,
            userId: audit.userId,
            ipAddress: audit.ip,
            details: 'Updated draft invoice header',
            changes: {
              companyId,
              invoiceId: updated.id,
              patch: {
                ...patch,
                issuedAt: patch.issuedAt
                  ? patch.issuedAt.toISOString?.()
                  : patch.issuedAt,
                dueAt: patch.dueAt ? patch.dueAt.toISOString?.() : patch.dueAt,
              },
            },
          });
        }

        return updated;
      }) ??
      (async () => {
        // fallback if tx doesn't support .transaction
        const [inv] = await tx
          .select()
          .from(invoices)
          .where(
            and(eq(invoices.companyId, companyId), eq(invoices.id, invoiceId)),
          )
          .execute();

        if (!inv) throw new NotFoundException('Invoice not found');
        if (inv.status !== 'draft') {
          throw new BadRequestException('Only draft invoices can be edited');
        }

        const toDateOrNull = (v: any) => {
          if (v === undefined) return undefined;
          if (v === null || v === '') return null;
          const d = new Date(v);
          if (Number.isNaN(d.getTime())) {
            throw new BadRequestException('Invalid date');
          }
          return d;
        };

        const patch: any = {
          ...(dto.storeId !== undefined ? { storeId: dto.storeId } : {}),
          ...(dto.notes !== undefined
            ? { meta: withInvoiceNotes(inv.meta, cleanInvoiceNotes(dto.notes)) }
            : {}),
          ...(dto.customerSnapshot !== undefined
            ? { customerSnapshot: dto.customerSnapshot }
            : {}),
          ...(dto.issuedAt !== undefined
            ? { issuedAt: toDateOrNull(dto.issuedAt) }
            : {}),
          ...(dto.dueAt !== undefined
            ? { dueAt: toDateOrNull(dto.dueAt) }
            : {}),
          updatedAt: new Date(),
        };

        const [updated] = await tx
          .update(invoices)
          .set(patch)
          .where(
            and(eq(invoices.companyId, companyId), eq(invoices.id, invoiceId)),
          )
          .returning()
          .execute();

        if (audit?.userId) {
          await this.auditService.logAction({
            action: 'update',
            entity: 'invoice',
            entityId: updated.id,
            userId: audit.userId,
            ipAddress: audit.ip,
            details: 'Updated draft invoice header',
            changes: { companyId, invoiceId: updated.id, patch },
          });
        }

        return updated;
      })()
    );
  }

  // seed
  async seedDefaultInvoiceSeriesForCompany(companyId: string) {
    const prefix = 'INV-';
    const name = 'Default';
    const nextNumber = 1;

    const run = async (tx: DbType) => {
      // 1) Check if default series already exists (idempotent)
      const existing = await tx
        .select({ id: invoiceSeries.id })
        .from(invoiceSeries)
        .where(
          and(
            eq(invoiceSeries.companyId, companyId),
            isNull(invoiceSeries.storeId), // global
            isNull(invoiceSeries.year), // all years
            sql`lower(trim(${invoiceSeries.name})) = 'default'` as any,
          ),
        )
        .limit(1)
        .execute();

      if (existing.length) {
        return { created: false, id: existing[0].id };
      }

      // 2) Create default series
      const inserted = await tx
        .insert(invoiceSeries)
        .values({
          companyId,
          storeId: null,
          year: null,
          name,
          prefix,
          nextNumber,
          createdAt: new Date(),
          updatedAt: new Date(),
        } as any)
        .returning({ id: invoiceSeries.id })
        .execute();

      return { created: true, id: inserted[0].id };
    };

    const result = await this.db.transaction(run);

    // Keep cache in sync
    await this.cache.bumpCompanyVersion(companyId);

    return result;
  }

  async syncToZoho(
    companyId: string,
    invoiceId: string,
    actor?: User,
    ip?: string,
    input?: {
      customer?: {
        email: string;
        name?: string | null;
        companyName?: string | null;
      };
      softFailMissingCustomer?: boolean;
    },
    ctx?: { tx?: TxOrDb },
  ) {
    const outerTx = ctx?.tx;

    // Check invoice exists and get storeId before entering tx
    const [inv] = await this.db
      .select({ id: invoices.id, storeId: invoices.storeId })
      .from(invoices)
      .where(and(eq(invoices.companyId, companyId), eq(invoices.id, invoiceId)))
      .execute();

    if (!inv) throw new NotFoundException('Invoice not found');

    const zohoActive = inv.storeId
      ? await this.zohoService.isEnabled(companyId, inv.storeId)
      : false;

    if (!zohoActive) {
      throw new BadRequestException(
        'Zoho integration is not active for this store',
      );
    }

    const run = async (tx: TxOrDb) => {
      const [locked] = await tx
        .select({ id: invoices.id })
        .from(invoices)
        .where(
          and(eq(invoices.companyId, companyId), eq(invoices.id, invoiceId)),
        )
        .for('update')
        .execute();

      if (!locked) throw new NotFoundException('Invoice not found');

      return this.zohoInvoices.syncInvoiceToZohoTx(
        tx as any,
        companyId,
        invoiceId,
        actor,
        ip,
        input,
      );
    };

    const result = outerTx
      ? await run(outerTx)
      : await this.db.transaction(run);

    await this.cache.bumpCompanyVersion(companyId);
    return result;
  }

  async voidAndRecreateDraft(
    companyId: string,
    orderId: string,
    ctx?: { tx?: TxOrDb },
  ) {
    const tx = ctx?.tx ?? this.db;

    const [existingInvoice] = await tx
      .select()
      .from(invoices)
      .where(
        and(
          eq(invoices.companyId, companyId),
          eq(invoices.orderId, orderId),
          eq(invoices.type, 'invoice'),
        ),
      )
      .orderBy(sql`${invoices.createdAt} DESC` as any)
      .limit(1)
      .execute();

    if (!existingInvoice) return null;

    if (existingInvoice.status === 'draft') {
      return this.syncFromOrder(orderId, companyId, { tx });
    }

    // ✅ Reset back to draft but PRESERVE number + seriesId — they must never change
    await tx
      .update(invoices)
      .set({
        status: 'draft' as any,
        // number:    intentionally NOT cleared — permanent once assigned
        // seriesId:  intentionally NOT cleared — must match the number
        issuedAt: null,
        lockedAt: null,
        supplierSnapshot: null,
        customerSnapshot: null,
        subtotalMinor: 0,
        taxMinor: 0,
        totalMinor: 0,
        balanceMinor: 0,
        updatedAt: new Date(),
      })
      .where(eq(invoices.id, existingInvoice.id))
      .execute();

    // Delete old lines so syncFromOrder can recreate them fresh
    await tx
      .delete(invoiceLines)
      .where(
        and(
          eq(invoiceLines.companyId, companyId),
          eq(invoiceLines.invoiceId, existingInvoice.id),
        ),
      )
      .execute();

    return this.syncFromOrder(orderId, companyId, { tx });
  }
}
