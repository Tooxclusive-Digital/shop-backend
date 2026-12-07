import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db as DbType } from 'src/infrastructure/drizzle/types/drizzle';
import {
  invoiceLines,
  invoiceSeries,
  invoices,
  orderEvents,
  orderItems,
} from 'src/infrastructure/drizzle/schema';
import { InvoiceTotalsService } from './invoice-totals.service';
import { lineUnitMinor } from 'src/domains/commerce/orders/order-line-money';

type Tx = DbType;

/** How what's credited reached the customer. */
export type CreditNoteSettlement = 'refund' | 'store_credit' | 'exchange';

export type IssueCreditNoteInput = {
  companyId: string;
  orderId: string;
  /** The order lines coming back (a return, or a refund of items). */
  lines?: { orderItemId: string; quantity: number }[];
  /** Or, for a refund of an amount with no lines, the amount. */
  amountMinor?: number;
  reason?: string | null;
  settlement: CreditNoteSettlement;
  /** For an exchange: the replacement order. */
  exchangeOrderNumber?: string | null;
  refundId?: string | null;
  returnId?: string | null;
  userId?: string | null;
  /** When it was issued; now unless backfilling a past return. */
  issuedAt?: Date;
};

const LIVE = ['issued', 'partially_paid', 'paid'] as const;

/**
 * A store's credit note prefix, from its invoice prefix: INV- gives CN-,
 * INV-LSA- gives CN-LSA-. Numbers are unique across the company, so a
 * prefix already taken gets a digit (CN-LSA2-).
 */
export function creditNotePrefix(invoicePrefix: string, taken: string[]) {
  const base = /^INV/i.test(invoicePrefix)
    ? invoicePrefix.replace(/^INV/i, 'CN')
    : 'CN-';
  const used = new Set(taken.map((p) => p.toUpperCase()));
  let prefix = base;
  for (let n = 2; used.has(prefix.toUpperCase()); n++) {
    prefix = base.replace(/-?$/, `${n}-`);
  }
  return prefix;
}

/**
 * Credit notes: what corrects an issued invoice when items come back or
 * money is refunded. The invoice is never edited once issued; the credit
 * note references it, lists what's credited at the invoice's own prices
 * and tax, and says how it was settled (refunded, kept as store credit,
 * or exchanged for another order).
 *
 * Only for orders with a live invoice: an order with none has nothing to
 * correct. Numbered in a series of its own per store, from the store's
 * invoice prefix (INV-LSA- gives CN-LSA-), so numbers stay unique across
 * the company like invoice numbers.
 */
@Injectable()
export class CreditNotesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DbType,
    private readonly totals: InvoiceTotalsService,
  ) {}

  /** Issues the credit note, or returns null when the order has no live
   * invoice (or nothing to credit). */
  async issueForOrderInTx(tx: Tx, input: IssueCreditNoteInput) {
    const [inv] = await tx
      .select()
      .from(invoices)
      .where(
        and(
          eq(invoices.companyId, input.companyId),
          eq(invoices.orderId, input.orderId),
          eq(invoices.type, 'invoice'),
          inArray(invoices.status, [...LIVE]),
        ),
      )
      .orderBy(desc(invoices.issuedAt))
      .limit(1)
      .execute();
    if (!inv) return null;

    const lines = await this.linesFor(tx, input, inv.id);
    if (!lines.length) return null;

    const calcs = lines.map((l) =>
      this.totals.calcLine({
        quantity: l.quantity,
        unitPriceMinor: l.unitPriceMinor,
        tax: l.tax,
      }),
    );
    const subtotalMinor = calcs.reduce((s, c) => s + c.lineNetMinor, 0);
    const lineTaxMinor = calcs.reduce((s, c) => s + c.taxMinor, 0);

    // The invoice's own discount, shared out: what was credited is what
    // the customer was charged for these lines.
    const discountMinor =
      input.lines?.length && Number(inv.discountMinor ?? 0) > 0
        ? await this.sharedDiscount(tx, inv, subtotalMinor)
        : 0;
    const base = Math.max(subtotalMinor - discountMinor, 0);
    const taxMinor =
      subtotalMinor > 0 ? Math.round(lineTaxMinor * (base / subtotalMinor)) : 0;
    const totalMinor = base + taxMinor;

    const series = await this.seriesFor(tx, input.companyId, inv.storeId);
    const sequence = Number(series.nextNumber);
    const number = `${series.prefix}${String(sequence).padStart(Math.max(1, Number(series.padding ?? 6)), '0')}`;
    await tx
      .update(invoiceSeries)
      .set({
        nextNumber: sql`${invoiceSeries.nextNumber} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(invoiceSeries.id, series.id))
      .execute();

    const settled =
      input.settlement === 'refund'
        ? 'Refunded to the customer'
        : input.settlement === 'store_credit'
          ? 'Kept as the customer’s store credit'
          : `Exchanged${input.exchangeOrderNumber ? ` for order ${input.exchangeOrderNumber}` : ''}`;
    const supplier = (inv.supplierSnapshot ?? {}) as Record<string, any>;
    const footerNote = [
      `Credit note for invoice ${inv.number ?? ''}${input.reason?.trim() ? `: ${input.reason.trim()}` : ''}. ${settled}.`,
      supplier.footerNote,
    ]
      .filter(Boolean)
      .join(' · ');

    const now = new Date();
    const [note] = await tx
      .insert(invoices)
      .values({
        companyId: input.companyId,
        storeId: inv.storeId,
        orderId: inv.orderId,
        type: 'credit_note',
        status: 'issued',
        customerId: inv.customerId,
        billingAddressId: inv.billingAddressId,
        shippingAddressId: inv.shippingAddressId,
        customerSnapshot: inv.customerSnapshot,
        // Not a bill: no bank details to pay into.
        supplierSnapshot: { ...supplier, bankDetails: null, footerNote },
        seriesId: series.id,
        sequenceNumber: sequence,
        number,
        issuedAt: input.issuedAt ?? now,
        currency: inv.currency,
        exchangeRate: inv.exchangeRate,
        subtotalMinor,
        discountMinor,
        shippingMinor: 0,
        taxMinor,
        totalMinor,
        paidMinor: 0,
        balanceMinor: 0,
        lockedAt: now,
        creditedInvoiceId: inv.id,
        meta: {
          creditedInvoiceNumber: inv.number ?? null,
          reason: input.reason ?? null,
          settlement: input.settlement,
          exchangeOrderNumber: input.exchangeOrderNumber ?? null,
          refundId: input.refundId ?? null,
          returnId: input.returnId ?? null,
        },
      } as any)
      .returning()
      .execute();

    await tx
      .insert(invoiceLines)
      .values(
        lines.map((l, i) => ({
          companyId: input.companyId,
          invoiceId: note.id,
          productId: l.productId,
          variantId: l.variantId,
          orderId: inv.orderId,
          position: i + 1,
          description: l.description,
          quantity: l.quantity,
          unitPriceMinor: l.unitPriceMinor,
          discountMinor: 0,
          lineNetMinor: calcs[i].lineNetMinor,
          taxId: l.tax.taxId,
          taxName: l.tax.taxName,
          taxRateBps: l.tax.taxRateBps,
          taxInclusive: l.tax.taxInclusive,
          taxExempt: l.tax.taxExempt,
          taxMinor: calcs[i].taxMinor,
          lineTotalMinor: calcs[i].lineTotalMinor,
          meta: { orderItemId: l.orderItemId },
        })) as any,
      )
      .execute();

    await tx.insert(orderEvents).values({
      companyId: input.companyId,
      orderId: input.orderId,
      type: 'credit_note_issued',
      actorUserId: input.userId ?? null,
      message: `Credit note ${number} issued against invoice ${inv.number ?? ''}: ${new Intl.NumberFormat('en-NG', { style: 'currency', currency: inv.currency || 'NGN', currencyDisplay: 'narrowSymbol' }).format(totalMinor / 100)}. ${settled}`,
      meta: {
        creditNoteId: note.id,
        creditedInvoiceId: inv.id,
        totalMinor,
        refundId: input.refundId ?? null,
        returnId: input.returnId ?? null,
      },
    });

    return {
      id: note.id as string,
      number,
      totalMinor,
      currency: inv.currency,
      storeId: inv.storeId as string | null,
      creditedInvoiceNumber: inv.number ?? null,
    };
  }

  /** The credit note's lines: the returned order lines at the invoice's
   * prices and tax, or one line for an amount refunded. */
  private async linesFor(
    tx: Tx,
    input: IssueCreditNoteInput,
    invoiceId: string,
  ) {
    type Draft = {
      orderItemId: string | null;
      productId: string | null;
      variantId: string | null;
      description: string;
      quantity: number;
      unitPriceMinor: number;
      tax: {
        taxId: string | null;
        taxName: string | null;
        taxRateBps: number;
        taxInclusive: boolean;
        taxExempt: boolean;
      };
    };
    const noTax = {
      taxId: null,
      taxName: null,
      taxRateBps: 0,
      taxInclusive: false,
      taxExempt: true,
    };

    if (!input.lines?.length) {
      const amount = Math.round(Number(input.amountMinor ?? 0));
      if (amount <= 0) return [] as Draft[];
      return [
        {
          orderItemId: null,
          productId: null,
          variantId: null,
          description: `Refund${input.reason?.trim() ? `: ${input.reason.trim()}` : ''}`,
          quantity: 1,
          unitPriceMinor: amount,
          tax: noTax,
        },
      ] as Draft[];
    }

    const ids = [...new Set(input.lines.map((l) => l.orderItemId))];
    const [ordered, invoiced] = await Promise.all([
      tx
        .select({
          id: orderItems.id,
          name: orderItems.name,
          productId: orderItems.productId,
          variantId: orderItems.variantId,
          unitPrice: orderItems.unitPrice,
          unitPriceMinor: orderItems.unitPriceMinor,
        })
        .from(orderItems)
        .where(
          and(
            eq(orderItems.companyId, input.companyId),
            inArray(orderItems.id, ids),
          ),
        )
        .execute(),
      tx
        .select()
        .from(invoiceLines)
        .where(
          and(
            eq(invoiceLines.companyId, input.companyId),
            eq(invoiceLines.invoiceId, invoiceId),
          ),
        )
        .execute(),
    ]);
    const byId = new Map(ordered.map((o) => [o.id, o]));
    const items = invoiced.filter((l) => (l.meta as any)?.kind !== 'shipping');

    const drafts: Draft[] = [];
    for (const l of input.lines) {
      const o = byId.get(l.orderItemId);
      if (!o || l.quantity <= 0) continue;
      const match =
        (o.variantId && items.find((i) => i.variantId === o.variantId)) ||
        items.find((i) => i.description === o.name) ||
        null;
      drafts.push({
        orderItemId: o.id,
        productId: o.productId ?? null,
        variantId: o.variantId ?? null,
        description: match?.description ?? o.name,
        quantity: l.quantity,
        unitPriceMinor: match
          ? Number(match.unitPriceMinor ?? 0)
          : lineUnitMinor(o),
        tax: match
          ? {
              taxId: match.taxId ?? null,
              taxName: match.taxName ?? null,
              taxRateBps: Number(match.taxRateBps ?? 0),
              taxInclusive: !!match.taxInclusive,
              taxExempt: !!match.taxExempt,
            }
          : noTax,
      });
    }
    return drafts;
  }

  /** The invoice's discount, shared over this much of its subtotal. */
  private async sharedDiscount(
    tx: Tx,
    inv: typeof invoices.$inferSelect,
    creditedSubtotalMinor: number,
  ) {
    const lines = await tx
      .select({ net: invoiceLines.lineNetMinor, meta: invoiceLines.meta })
      .from(invoiceLines)
      .where(eq(invoiceLines.invoiceId, inv.id))
      .execute();
    const itemsSubtotal = lines
      .filter((l) => (l.meta as any)?.kind !== 'shipping')
      .reduce((s, l) => s + Number(l.net ?? 0), 0);
    if (itemsSubtotal <= 0) return 0;
    return Math.min(
      creditedSubtotalMinor,
      Math.round(
        (Number(inv.discountMinor ?? 0) * creditedSubtotalMinor) /
          itemsSubtotal,
      ),
    );
  }

  /** The store's credit note series, made on first use from its invoice
   * prefix. Locked for the number about to be taken. */
  private async seriesFor(tx: Tx, companyId: string, storeId: string | null) {
    const sameStore = storeId
      ? eq(invoiceSeries.storeId, storeId)
      : isNull(invoiceSeries.storeId);
    const find = () =>
      tx
        .select()
        .from(invoiceSeries)
        .where(
          and(
            eq(invoiceSeries.companyId, companyId),
            eq(invoiceSeries.type, 'credit_note'),
            sameStore,
            isNull(invoiceSeries.year),
          ),
        )
        .limit(1)
        .for('update')
        .execute();

    let [series] = await find();
    if (series) return series;

    const all = await tx
      .select({
        prefix: invoiceSeries.prefix,
        type: invoiceSeries.type,
        storeId: invoiceSeries.storeId,
      })
      .from(invoiceSeries)
      .where(eq(invoiceSeries.companyId, companyId))
      .execute();
    const invoicePrefix =
      all.find((s) => s.type === 'invoice' && s.storeId === storeId)?.prefix ??
      all.find((s) => s.type === 'invoice' && !s.storeId)?.prefix ??
      'INV-';
    const prefix = creditNotePrefix(
      invoicePrefix,
      all.map((s) => s.prefix),
    );

    await tx
      .insert(invoiceSeries)
      .values({
        companyId,
        storeId,
        type: 'credit_note',
        name: 'Credit notes',
        prefix,
        padding: 6,
        nextNumber: 1,
        year: null,
      })
      .onConflictDoNothing()
      .execute();
    [series] = await find();
    return series;
  }
}
