import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  bankAccounts,
  customers,
  expenseCategories,
  expenses,
  inventoryLocations,
  invoiceLines,
  invoices,
  orderCustomItems,
  orderItems,
  orders,
  paymentAllocations,
  payments,
  returnItems,
  returns,
  suppliers,
} from 'src/infrastructure/drizzle/schema';
import type { ReportData, ReportQuery, ReportRow } from '../report-data.types';
import { humanLabel } from '../report-labels';

/** Money is stored in minor units; reports present major units. */
const toMajor = (minor: unknown): number => Number(minor ?? 0) / 100;

/** Basis points to a percent label: 750 -> "7.50%". */
const bpsToPercent = (bps: unknown): string =>
  `${(Number(bps ?? 0) / 100).toFixed(2)}%`;

/**
 * Statuses that represent a real, issued document. Drafts are excluded
 * everywhere: they are not yet a claim on anyone, and including them
 * would overstate both revenue and tax owed. Voids are excluded for the
 * same reason.
 */
/**
 * How a customer is labelled in reports.
 *
 * The issuance-time snapshot comes first, then the live customer record.
 * Invoices are frequently written with customer_id null (every invoice in
 * production at time of writing), while customerSnapshot is always
 * populated — joining first would label every row "Unknown customer".
 * Analytics resolves names the same way, so the two agree.
 */
const CUSTOMER_LABEL = sql<string>`coalesce(nullif(trim(${invoices.customerSnapshot} ->> 'name'), ''), nullif(trim(${invoices.customerSnapshot} ->> 'companyName'), ''), nullif(trim(${customers.displayName}), ''), nullif(trim(${customers.companyName}), ''), nullif(trim(concat_ws(' ', ${customers.firstName}, ${customers.lastName})), ''), 'Unknown customer')`;

/**
 * The timezone, safe to inline into SQL.
 *
 * It has to be inlined rather than bound as a parameter: Postgres matches
 * GROUP BY against SELECT by expression text, and a bound value produces
 * $1 in one and $2 in the other, so it rejects them as different
 * expressions. Inlining means validating — an IANA zone is letters,
 * digits and /+_- only, and anything else falls back to UTC rather than
 * reaching the query.
 */
function safeZone(zone: string | undefined): string {
  if (!zone || !/^[A-Za-z0-9/_+-]{1,64}$/.test(zone)) return 'UTC';
  return zone;
}

/**
 * The customer column, linking to the customer record.
 *
 * Defined once so every report that names a customer links the same way,
 * and so the id field they must emit is stated in one place.
 */
const CUSTOMER_COLUMN = {
  field: 'customer',
  title: 'Customer',
  linkTo: { hrefBase: '/customers', idField: 'customerId' },
} as const;

const LIVE_INVOICE_STATUSES = ['issued', 'partially_paid', 'paid'] as const;

/**
 * Orders that are a sale: paid, or the goods handed over. Below Enterprise
 * invoicing is a plugin and off by default, so those merchants' orders are
 * marked paid with no invoice at all; history imported from another
 * platform (LSA home's Shopify orders) has none either. The sales reports
 * read invoices, so without these they showed nothing for those sales.
 */
const SOLD_ORDER_STATUSES = [
  'paid',
  'awaiting_dispatch',
  'fulfilled',
  'dispatched',
  'completed',
  'lay_buy',
  'partially_refunded',
] as const;

/** An order's money in minor units, from its major-unit columns: older
 * orders have no *_minor values, and these are always set. */
const orderMinor = (column: unknown) => sql`round((${column}) * 100)`;

/** Who an order with no invoice was for: its customer, or the name on it. */
const ORDER_CUSTOMER_LABEL = sql<string>`coalesce(nullif(trim(${customers.displayName}), ''), nullif(trim(${customers.companyName}), ''), nullif(trim(concat_ws(' ', ${customers.firstName}, ${customers.lastName})), ''), nullif(trim(concat_ws(' ', ${orders.billingAddress} ->> 'firstName', ${orders.billingAddress} ->> 'lastName')), ''), 'Unknown customer')`;

/**
 * Where an invoiced sale happened: its order's location (the shop for a
 * till sale, the one it ships from for an online order), else its
 * quote's. The Invoices list filters by location the same way. Needs the
 * invoice's own order joined as `orders`.
 */
const INVOICE_LOCATION = sql<
  string | null
>`coalesce(${orders.originInventoryLocationId}, (select qr.location_id from quote_requests qr where qr.id = ${invoices.quoteRequestId}))`;

/**
 * Where a payment's money was taken: its order's location, else the
 * location of the invoice it settles (that invoice's order, else its
 * quote). Needs the payment's order joined as `orders` and its invoice
 * as `invoices`.
 */
const PAYMENT_LOCATION = sql<
  string | null
>`coalesce(${orders.originInventoryLocationId}, (select o.origin_inventory_location_id from orders o where o.id = ${invoices.orderId}), (select qr.location_id from quote_requests qr where qr.id = ${invoices.quoteRequestId}))`;

/** A returned line's value: its units at the line's price, from
 * unit_price when unit_price_minor is empty (see order-line-money.ts). */
const RETURNED_VALUE_MINOR = sql`${returnItems.quantity} * coalesce(nullif(${orderItems.unitPriceMinor}, 0), round(${orderItems.unitPrice} * 100))`;

/** What a return line resolved to, as the report names it. */
const RESOLUTION_LABEL: Record<string, string> = {
  refund: 'Refund',
  store_credit: 'Store credit',
  exchange: 'Exchange',
  none: 'No payout',
  pending: 'Not processed yet',
};

/** Adds numeric fields of rows that share a key, keeping the first row's
 * other fields. */
function mergeRows<T extends Record<string, unknown>>(
  rows: T[],
  key: (row: T) => string,
  sum: (keyof T)[],
): T[] {
  const byKey = new Map<string, T>();
  for (const row of rows) {
    const k = key(row);
    const seen = byKey.get(k);
    if (!seen) {
      byKey.set(k, { ...row });
      continue;
    }
    for (const f of sum) {
      (seen as Record<keyof T, unknown>)[f] =
        Number(seen[f] ?? 0) + Number(row[f] ?? 0);
    }
  }
  return [...byKey.values()];
}

/**
 * Finance reporting: tax, sales, payments, credit notes and discounts.
 *
 * These are period reports — each takes a from/to window and answers a
 * question about what happened inside it.
 *
 * Invoices are counted by issue date rather than fulfilment date. That is
 * the tax point, so it is the basis a filing has to agree with, and it is
 * why these figures will not tie back to Gross Sales in Analytics.
 */
@Injectable()
export class FinanceReportService {
  constructor(@Inject(DRIZZLE) private readonly drizzle: db) {}

  /** Shared predicate: live invoices for a company in a window. */
  private invoiceWindow(q: ReportQuery, type: 'invoice' | 'credit_note') {
    const clauses = [
      eq(invoices.companyId, q.companyId),
      eq(invoices.type, type),
      inArray(invoices.status, [...LIVE_INVOICE_STATUSES]),
    ];
    if (q.from) clauses.push(gte(invoices.issuedAt, new Date(q.from)));
    if (q.to) clauses.push(lte(invoices.issuedAt, new Date(q.to)));
    if (q.storeId) clauses.push(eq(invoices.storeId, q.storeId));
    if (q.customerId) clauses.push(eq(invoices.customerId, q.customerId));
    return and(...clauses);
  }

  /**
   * Shared predicate: sold orders in a window that have no live invoice,
   * dated by when the order was placed. An order with a live invoice is
   * counted through that invoice, so nothing is counted twice; one whose
   * invoice is still a draft counts here until the invoice is issued.
   */
  private ordersWithoutInvoice(q: ReportQuery) {
    const clauses = [
      eq(orders.companyId, q.companyId),
      inArray(orders.status, [...SOLD_ORDER_STATUSES]),
      sql`not exists (
        select 1 from ${invoices} i
        where i.order_id = ${orders.id}
          and i.company_id = ${orders.companyId}
          and i.type = 'invoice'
          and i.status in (${sql.join(
            LIVE_INVOICE_STATUSES.map((st) => sql`${st}`),
            sql`, `,
          )})
      )`,
    ];
    if (q.from) clauses.push(gte(orders.createdAt, new Date(q.from)));
    if (q.to) clauses.push(lte(orders.createdAt, new Date(q.to)));
    if (q.storeId) clauses.push(eq(orders.storeId, q.storeId));
    if (q.customerId) clauses.push(eq(orders.customerId, q.customerId));
    return and(...clauses);
  }

  /**
   * A day expression in the report's own timezone.
   *
   * Timestamps are stored as absolute instants (timestamptz), so grouping
   * them raw buckets by UTC day. A sale at 00:30 in Lagos would be
   * reported under the previous day while still sitting inside a range
   * that starts at local midnight — the filter and the grouping have to
   * agree about when a day begins.
   */
  private day(column: unknown, q: ReportQuery) {
    return sql`date(${column} at time zone ${sql.raw(`'${safeZone(q.timezone)}'`)})`;
  }

  private period(q: ReportQuery) {
    return q.from && q.to ? { from: q.from, to: q.to } : null;
  }

  // ---------------------------------------------------------------- tax

  /**
   * VAT per rate, from issued invoice lines.
   *
   * Grouped per rate rather than read off the invoice-level tax total so
   * that standard-rated and zero-rated bases stay separable — a filing
   * needs them apart, and an invoice-level sum cannot be split back out.
   *
   * Reads the tax columns on invoice_lines rather than the dedicated
   * invoice_line_taxes table: that table is empty in production, so
   * joining it would report zero VAT on invoices that plainly charged it.
   */
  async taxSummary(q: ReportQuery): Promise<ReportData> {
    const byRate = (type: 'invoice' | 'credit_note') =>
      this.drizzle
        .select({
          name: sql<string>`coalesce(nullif(${invoiceLines.taxName}, ''), 'Zero-rated')`,
          rateBps: invoiceLines.taxRateBps,
          base: sql<string>`sum(${invoiceLines.lineNetMinor})`,
          amount: sql<string>`sum(${invoiceLines.taxMinor})`,
        })
        .from(invoiceLines)
        .innerJoin(invoices, eq(invoiceLines.invoiceId, invoices.id))
        .where(this.invoiceWindow(q, type))
        .groupBy(invoiceLines.taxName, invoiceLines.taxRateBps)
        .orderBy(desc(invoiceLines.taxRateBps));
    const [sold, credited] = await Promise.all([
      byRate('invoice'),
      byRate('credit_note'),
    ]);

    // Credit notes (returns, refunds) take their VAT back in the period
    // they're issued, even when the sale was in an earlier one.
    const rows = sold.map((r) => ({ ...r }));
    for (const c of credited) {
      const row = rows.find(
        (r) => r.name === c.name && r.rateBps === c.rateBps,
      );
      if (row) {
        row.base = String(Number(row.base ?? 0) - Number(c.base ?? 0));
        row.amount = String(Number(row.amount ?? 0) - Number(c.amount ?? 0));
      } else {
        rows.push({
          ...c,
          base: String(-Number(c.base ?? 0)),
          amount: String(-Number(c.amount ?? 0)),
        });
      }
    }

    // Orders with no invoice record a tax total but no rate, so they get
    // a row of their own rather than being guessed into one.
    const [noInvoice] = await this.drizzle
      .select({
        count: sql<string>`count(*)`,
        base: sql<string>`coalesce(sum(${orderMinor(sql`${orders.subtotal} - ${orders.discountTotal}`)}), 0)`,
        amount: sql<string>`coalesce(sum(${orderMinor(orders.taxTotal)}), 0)`,
      })
      .from(orders)
      .where(this.ordersWithoutInvoice(q));

    const mapped = rows.map((r) => ({
      name: r.name,
      rate: bpsToPercent(r.rateBps),
      base: toMajor(r.base),
      amount: toMajor(r.amount),
    }));
    if (Number(noInvoice?.count ?? 0) > 0) {
      mapped.push({
        name: 'Orders without an invoice',
        rate: '—',
        base: toMajor(noInvoice.base),
        amount: toMajor(noInvoice.amount),
      });
    }

    return {
      columns: [
        { field: 'name', title: 'Tax' },
        { field: 'rate', title: 'Rate', align: 'right' },
        { field: 'base', title: 'Taxable base', align: 'right', money: true },
        { field: 'amount', title: 'VAT', align: 'right', money: true },
      ],
      rows: mapped,
      totals: {
        name: 'Total',
        rate: '',
        base: mapped.reduce((s, r) => s + r.base, 0),
        amount: mapped.reduce((s, r) => s + r.amount, 0),
      },
      period: this.period(q),
      emptyMessage: 'Nothing was sold in this period.',
    };
  }

  // -------------------------------------------------------------- sales

  /**
   * Every sale in the period, oldest first: an issued invoice, or an
   * order sold with no invoice. Each shows its invoice and its order,
   * either of which can be missing, and links to them.
   *
   * A sale belongs to its location: an invoice's order's (else its
   * quote's), or the order's for an order with no invoice. Filtered to a
   * location, only its sales count.
   */
  async salesSummary(q: ReportQuery): Promise<ReportData> {
    const invoiceSales = await this.drizzle
      .select({
        at: invoices.issuedAt,
        day: sql<string>`${this.day(invoices.issuedAt, q)}`,
        invoiceId: invoices.id,
        invoiceNumber: invoices.number,
        orderId: orders.id,
        orderNumber: sql<
          string | null
        >`coalesce(${orders.orderNumber}, ${invoices.meta} ->> 'orderNumber')`,
        locationId: inventoryLocations.id,
        location: inventoryLocations.name,
        gross: sql<string>`${invoices.subtotalMinor}`,
        // Invoice-level discount, which is not the same thing as a
        // discount code redemption — an invoice can be discounted by
        // hand with no code involved. Shown as its own column so the
        // two are never conflated.
        discount: sql<string>`${invoices.discountMinor}`,
        net: sql<string>`${invoices.subtotalMinor} - ${invoices.discountMinor}`,
        tax: sql<string>`${invoices.taxMinor}`,
        total: sql<string>`${invoices.totalMinor}`,
      })
      .from(invoices)
      .leftJoin(
        orders,
        and(
          eq(orders.id, invoices.orderId),
          eq(orders.companyId, invoices.companyId),
        ),
      )
      .leftJoin(
        inventoryLocations,
        and(
          eq(inventoryLocations.companyId, invoices.companyId),
          sql`${inventoryLocations.id} = ${INVOICE_LOCATION}`,
        ),
      )
      .where(
        and(
          this.invoiceWindow(q, 'invoice'),
          q.locationId
            ? sql`${INVOICE_LOCATION} = ${q.locationId}::uuid`
            : undefined,
        ),
      );

    const orderSales = await this.drizzle
      .select({
        at: orders.createdAt,
        day: sql<string>`${this.day(orders.createdAt, q)}`,
        orderId: orders.id,
        orderNumber: orders.orderNumber,
        locationId: inventoryLocations.id,
        location: inventoryLocations.name,
        gross: sql<string>`${orderMinor(orders.subtotal)}`,
        discount: sql<string>`${orderMinor(orders.discountTotal)}`,
        net: sql<string>`${orderMinor(sql`${orders.subtotal} - ${orders.discountTotal}`)}`,
        tax: sql<string>`${orderMinor(orders.taxTotal)}`,
        total: sql<string>`${orderMinor(orders.total)}`,
      })
      .from(orders)
      .leftJoin(
        inventoryLocations,
        and(
          eq(inventoryLocations.companyId, orders.companyId),
          eq(inventoryLocations.id, orders.originInventoryLocationId),
        ),
      )
      .where(
        and(
          this.ordersWithoutInvoice(q),
          q.locationId
            ? eq(orders.originInventoryLocationId, q.locationId)
            : undefined,
        ),
      );

    // An order sold with no invoice has no invoice id or number.
    type Sale = {
      at: Date | string | null;
      day: string;
      invoiceId?: string | null;
      invoiceNumber?: string | null;
      orderId: string | null;
      orderNumber: string | null;
      locationId: string | null;
      location: string | null;
      gross: string;
      discount: string;
      net: string;
      tax: string;
      total: string;
    };
    const toRow = (r: Sale) => ({
      at: r.at ? new Date(r.at).getTime() : 0,
      day: String(r.day),
      invoiceId: r.invoiceId ?? '',
      invoiceNumber: r.invoiceNumber || '—',
      orderId: r.orderId ?? '',
      orderNumber: r.orderNumber || '—',
      locationId: r.locationId ?? '',
      location: (r.location ?? '').trim() || '—',
      gross: toMajor(r.gross),
      discount: toMajor(r.discount),
      net: toMajor(r.net),
      tax: toMajor(r.tax),
      total: toMajor(r.total),
    });
    const mapped = [...invoiceSales.map(toRow), ...orderSales.map(toRow)]
      .sort((a, b) => a.at - b.at)
      .map(({ at: _at, ...r }) => r);

    return {
      columns: [
        { field: 'day', title: 'Date' },
        {
          field: 'invoiceNumber',
          title: 'Invoice',
          linkTo: { hrefBase: '/sales/invoices', idField: 'invoiceId' },
        },
        {
          field: 'orderNumber',
          title: 'Order',
          linkTo: { hrefBase: '/sales/orders', idField: 'orderId' },
        },
        { field: 'location', title: 'Location' },
        { field: 'gross', title: 'Gross', align: 'right', money: true },
        { field: 'discount', title: 'Discount', align: 'right', money: true },
        { field: 'net', title: 'Net', align: 'right', money: true },
        { field: 'tax', title: 'Tax', align: 'right', money: true },
        { field: 'total', title: 'Total', align: 'right', money: true },
      ],
      rows: mapped,
      totals: {
        day: 'Total',
        invoiceNumber: '',
        orderNumber: '',
        location: '',
        gross: mapped.reduce((s, r) => s + r.gross, 0),
        discount: mapped.reduce((s, r) => s + r.discount, 0),
        net: mapped.reduce((s, r) => s + r.net, 0),
        tax: mapped.reduce((s, r) => s + r.tax, 0),
        total: mapped.reduce((s, r) => s + r.total, 0),
      },
      period: this.period(q),
      emptyMessage: q.locationId
        ? 'Nothing was sold at this location in this period.'
        : 'Nothing was sold in this period.',
    };
  }

  /**
   * What sold, by line. Ranked by revenue since that is the question.
   *
   * No discount column: discounts are recorded on the invoice, not the
   * line (invoice_lines.discount_minor is zero throughout), so there is
   * no honest way to attribute a discount to an individual item. The
   * discount appears on Sales Summary and Sales by Customer instead.
   */
  async salesByItem(q: ReportQuery): Promise<ReportData> {
    const rows = await this.drizzle
      .select({
        description: invoiceLines.description,
        qty: sql<string>`sum(${invoiceLines.quantity})`,
        net: sql<string>`sum(${invoiceLines.lineNetMinor})`,
        tax: sql<string>`sum(${invoiceLines.taxMinor})`,
        total: sql<string>`sum(${invoiceLines.lineTotalMinor})`,
      })
      .from(invoiceLines)
      .innerJoin(invoices, eq(invoiceLines.invoiceId, invoices.id))
      .where(this.invoiceWindow(q, 'invoice'))
      .groupBy(invoiceLines.description)
      .orderBy(desc(sql`sum(${invoiceLines.lineTotalMinor})`));

    // Lines of orders with no invoice: products and custom items. Orders
    // keep tax on the order, not the line, so these lines carry none.
    const [orderLines, customLines] = await Promise.all([
      this.drizzle
        .select({
          description: orderItems.name,
          qty: sql<string>`sum(${orderItems.quantity})`,
          total: sql<string>`sum(${orderMinor(orderItems.lineTotal)})`,
        })
        .from(orderItems)
        .innerJoin(orders, eq(orderItems.orderId, orders.id))
        .where(this.ordersWithoutInvoice(q))
        .groupBy(orderItems.name),
      this.drizzle
        .select({
          description: orderCustomItems.name,
          qty: sql<string>`sum(${orderCustomItems.quantity})`,
          total: sql<string>`sum(${orderMinor(orderCustomItems.lineTotal)})`,
        })
        .from(orderCustomItems)
        .innerJoin(orders, eq(orderCustomItems.orderId, orders.id))
        .where(this.ordersWithoutInvoice(q))
        .groupBy(orderCustomItems.name),
    ]);

    const mapped = mergeRows(
      [
        ...rows.map((r) => ({
          description: r.description,
          qty: Number(r.qty ?? 0),
          net: toMajor(r.net),
          tax: toMajor(r.tax),
          total: toMajor(r.total),
        })),
        ...[...orderLines, ...customLines].map((r) => ({
          description: r.description,
          qty: Number(r.qty ?? 0),
          net: toMajor(r.total),
          tax: 0,
          total: toMajor(r.total),
        })),
      ],
      (r) => r.description,
      ['qty', 'net', 'tax', 'total'],
    ).sort((a, b) => b.total - a.total);

    return {
      columns: [
        { field: 'description', title: 'Item' },
        { field: 'qty', title: 'Qty', align: 'right' },
        { field: 'net', title: 'Net', align: 'right', money: true },
        { field: 'tax', title: 'Tax', align: 'right', money: true },
        { field: 'total', title: 'Total', align: 'right', money: true },
      ],
      rows: mapped,
      totals: {
        description: 'Total',
        qty: mapped.reduce((s, r) => s + r.qty, 0),
        net: mapped.reduce((s, r) => s + r.net, 0),
        tax: mapped.reduce((s, r) => s + r.tax, 0),
        total: mapped.reduce((s, r) => s + r.total, 0),
      },
      period: this.period(q),
      emptyMessage: 'Nothing was sold in this period.',
    };
  }

  /**
   * What each item sold for, minus what it cost — the profit on it.
   *
   * Reads order lines rather than invoice lines: cost is snapshotted onto
   * order_items.unit_cost at the moment of sale, and that snapshot is the
   * whole point — restocking at a new price must not rewrite the margin
   * on orders already placed.
   *
   * Lines with no recorded cost are excluded, not treated as free. Every
   * order placed before cost existed has none, and counting those as zero
   * would report 100% margin on the entire back catalogue. The excluded
   * count is returned so the number is never read as complete when it is
   * not.
   *
   * Known limit: this is line revenue, before any order-level discount.
   * A discount code applies to the order, not to a line, so there is no
   * correct way to split it across items here — an order discounted by a
   * code will show slightly more profit than was really made. Worth
   * apportioning if it becomes material.
   */
  async grossProfit(q: ReportQuery): Promise<ReportData> {
    const clauses = [
      eq(orders.companyId, q.companyId),
      // Fulfilled only, matching Profit & Loss so the two reconcile. An
      // unfulfilled order can still be cancelled, and profit on goods that
      // never left is not profit.
      eq(orders.status, 'fulfilled'),
    ];
    // The date the sale happened, not the date the order was started.
    const soldAt = sql`coalesce(${orders.fulfilledAt}, ${orders.createdAt})`;
    if (q.from) clauses.push(gte(soldAt, new Date(q.from)));
    if (q.to) clauses.push(lte(soldAt, new Date(q.to)));
    if (q.storeId) clauses.push(eq(orders.storeId, q.storeId));

    const window = and(...clauses);

    const rows = await this.drizzle
      .select({
        name: orderItems.name,
        qty: sql<string>`sum(${orderItems.quantity})`,
        // unitPrice (naira) and unitPriceMinor (kobo) are populated
        // inconsistently, so normalise per row — see profitAndLoss().
        // unitCost has no minor twin and is always naira.
        revenue: sql<string>`sum(coalesce(nullif(${orderItems.unitPriceMinor}, 0), cast(${orderItems.unitPrice} as numeric) * 100) * ${orderItems.quantity})`,
        cost: sql<string>`sum(${orderItems.unitCost} * 100 * ${orderItems.quantity})`,
      })
      .from(orderItems)
      .innerJoin(orders, eq(orderItems.orderId, orders.id))
      .where(and(window, sql`${orderItems.unitCost} IS NOT NULL`))
      .groupBy(orderItems.name)
      .orderBy(
        desc(
          sql`sum(coalesce(nullif(${orderItems.unitPriceMinor}, 0), cast(${orderItems.unitPrice} as numeric) * 100) * ${orderItems.quantity}) - sum(${orderItems.unitCost} * 100 * ${orderItems.quantity})`,
        ),
      );

    // How much of the period this report cannot speak for.
    const [skipped] = await this.drizzle
      .select({
        lines: sql<string>`count(*)`,
        revenue: sql<string>`COALESCE(sum(coalesce(nullif(${orderItems.unitPriceMinor}, 0), cast(${orderItems.unitPrice} as numeric) * 100) * ${orderItems.quantity}), 0)`,
      })
      .from(orderItems)
      .innerJoin(orders, eq(orderItems.orderId, orders.id))
      .where(and(window, sql`${orderItems.unitCost} IS NULL`))
      .execute();

    const mapped = rows.map((r) => {
      const revenue = toMajor(r.revenue);
      const cost = toMajor(r.cost);
      const profit = revenue - cost;
      return {
        name: r.name,
        qty: Number(r.qty ?? 0),
        revenue,
        cost,
        profit,
        margin: revenue > 0 ? Number(((profit / revenue) * 100).toFixed(1)) : 0,
      };
    });

    const totalRevenue = mapped.reduce((s, r) => s + r.revenue, 0);
    const totalProfit = mapped.reduce((s, r) => s + r.profit, 0);
    const skippedLines = Number(skipped?.lines ?? 0);

    return {
      columns: [
        { field: 'name', title: 'Item' },
        { field: 'qty', title: 'Qty', align: 'right' },
        { field: 'revenue', title: 'Sold for', align: 'right', money: true },
        { field: 'cost', title: 'Cost you', align: 'right', money: true },
        { field: 'profit', title: 'Profit', align: 'right', money: true },
        { field: 'margin', title: 'Margin %', align: 'right' },
      ],
      rows: mapped,
      totals: {
        name: 'Total',
        qty: mapped.reduce((s, r) => s + r.qty, 0),
        revenue: totalRevenue,
        cost: mapped.reduce((s, r) => s + r.cost, 0),
        profit: totalProfit,
        margin:
          totalRevenue > 0
            ? Number(((totalProfit / totalRevenue) * 100).toFixed(1))
            : 0,
      },
      period: this.period(q),
      emptyMessage: skippedLines
        ? `Nothing here yet — ${skippedLines} item${
            skippedLines === 1 ? '' : 's'
          } sold in this period, but none of them have a cost price set. Add one on the product to see what you made.`
        : 'Nothing was fulfilled in this period.',
      // Always says what this figure is not: it is profit before the cost
      // of running the business, and a merchant reading a healthy number
      // here should know where to find the one that counts.
      note: [
        skippedLines
          ? `${skippedLines} item${skippedLines === 1 ? '' : 's'} left out — no cost price set, so there is no way to tell what you made on them.`
          : null,
        'This is profit on the goods only — business expenses are not taken off. Profit & Loss has the full picture.',
      ]
        .filter(Boolean)
        .join(' '),
    };
  }

  // --------------------------------------------------------- profit & loss

  /**
   * Revenue, what it cost, what was spent, and what is left.
   *
   * The one report that answers "did I make money" rather than a piece of
   * it. Laid out as a statement — labelled lines with running subtotals —
   * rather than a grid, because that is how a P&L is read.
   *
   * Every line above expenses comes from orders, on one basis and one
   * window. An earlier version took revenue from invoices and cost from
   * orders, which put the two halves of gross profit on different tables:
   * an order with no issued invoice contributed its cost and none of its
   * revenue, and the report showed a loss on a profitable sale. Whatever
   * else it costs to measure at the order, both halves now count the same
   * sales.
   *
   * Tax is excluded — it is not the merchant's money. Orders record it
   * separately, so revenue here is subtotal less discount, matching what
   * Sales Summary reports for the same sales.
   */
  async profitAndLoss(q: ReportQuery): Promise<ReportData> {
    const orderClauses = [
      eq(orders.companyId, q.companyId),
      // Fulfilled only, and allow-listed rather than excluded. An order
      // that has not shipped can still be cancelled, so counting it as
      // profit claims money the merchant may never keep — and the
      // exclusion list this used to carry meant any status added later
      // counted as revenue by default, which is the wrong way to be wrong
      // about a bottom line.
      eq(orders.status, 'fulfilled'),
    ];
    // Dated by when the sale actually happened. An order can be built up
    // over days before dispatch, so createdAt puts revenue in a period
    // the goods had not left in. fulfilledAt is null on orders that
    // predate the column, hence the fallback.
    const soldAt = sql`coalesce(${orders.fulfilledAt}, ${orders.createdAt})`;
    if (q.from) orderClauses.push(gte(soldAt, new Date(q.from)));
    if (q.to) orderClauses.push(lte(soldAt, new Date(q.to)));
    if (q.storeId) orderClauses.push(eq(orders.storeId, q.storeId));
    const orderWindow = and(...orderClauses);

    const [sales, cogs, missingCost, spend] = await Promise.all([
      // Normalised per row, not per aggregate. orders carries both a
      // legacy naira `subtotal` and a `subtotalMinor` in kobo, and the two
      // are populated inconsistently — summing the naira column raw read
      // 58x the real figure here, because rows written down the newer path
      // hold kobo in it. Deciding kobo-vs-naira per row is what the
      // dashboard's gross-sales card does, so the two now agree.
      this.drizzle
        .select({
          net: sql<string>`
            COALESCE(
              sum(
                coalesce(
                  nullif(${orders.subtotalMinor}, 0),
                  cast(${orders.subtotal} as numeric) * 100
                )
                -
                coalesce(
                  nullif(${orders.discountTotalMinor}, 0),
                  cast(${orders.discountTotal} as numeric) * 100
                )
              ),
              0
            )
          `,
        })
        .from(orders)
        .where(orderWindow)
        .execute(),

      this.drizzle
        .select({
          cost: sql<string>`COALESCE(sum(${orderItems.unitCost} * 100 * ${orderItems.quantity}), 0)`,
        })
        .from(orderItems)
        .innerJoin(orders, eq(orderItems.orderId, orders.id))
        .where(and(orderWindow, sql`${orderItems.unitCost} IS NOT NULL`))
        .execute(),

      // Cost of goods is only as complete as the cost prices behind it.
      this.drizzle
        .select({ lines: sql<string>`count(*)` })
        .from(orderItems)
        .innerJoin(orders, eq(orderItems.orderId, orders.id))
        .where(and(orderWindow, sql`${orderItems.unitCost} IS NULL`))
        .execute(),

      // Apportioned, not summed whole: a prepaid expense belongs to the
      // months it covers, not the month it was paid in.
      this.drizzle
        .select({
          category: sql<string>`coalesce(${expenseCategories.name}, 'Uncategorised')`,
          amount: sql<string>`sum(${this.apportioned(q)})`,
          // How many rows in this group are prepaid, so the report can
          // say why its total differs from the Expenses page.
          spread: sql<string>`count(*) filter (where ${expenses.coversFrom} is not null)`,
        })
        .from(expenses)
        .leftJoin(
          expenseCategories,
          eq(expenses.categoryId, expenseCategories.id),
        )
        .where(this.expenseCoverageWindow(q))
        .groupBy(expenseCategories.name)
        .orderBy(desc(sql`sum(${this.apportioned(q)})`)),
    ]);

    // Minor units after the per-row normalisation above.
    const revenue = toMajor(sales[0]?.net);
    const costOfGoods = toMajor(cogs[0]?.cost);
    const grossProfit = revenue - costOfGoods;
    const totalExpenses = spend.reduce((s, r) => s + Number(r.amount ?? 0), 0);
    const spread = spend.reduce((s, r) => s + Number(r.spread ?? 0), 0);
    const netProfit = grossProfit - totalExpenses;
    const skippedLines = Number(missingCost[0]?.lines ?? 0);

    // A statement, not a table: `emphasis` marks the subtotal lines so the
    // client can weight them, and blank rows separate the sections.
    const rows: ReportRow[] = [
      { line: 'Revenue', amount: revenue, emphasis: null },
      { line: 'Cost of goods sold', amount: -costOfGoods, emphasis: null },
      { line: 'Gross profit', amount: grossProfit, emphasis: 'yes' },
      { line: '', amount: null, emphasis: null },
    ];

    if (spend.length) {
      // The header carries no figure of its own — the total is its own
      // line below, so a number here would read as a duplicate.
      rows.push({ line: 'Expenses', amount: null, emphasis: 'yes' });
      for (const r of spend) {
        rows.push({
          line: `    ${r.category}`,
          amount: -Number(r.amount ?? 0),
          emphasis: null,
        });
      }
      rows.push({
        line: 'Total expenses',
        amount: -totalExpenses,
        emphasis: 'yes',
      });
    } else {
      rows.push({ line: 'Expenses', amount: 0, emphasis: null });
    }

    rows.push({ line: '', amount: null, emphasis: null });
    rows.push({ line: 'Net profit', amount: netProfit, emphasis: 'yes' });

    const notes: string[] = [];
    if (skippedLines) {
      notes.push(
        `Cost of goods leaves out ${skippedLines} sold item${
          skippedLines === 1 ? '' : 's'
        } with no cost price set, so profit is shown higher than it was.`,
      );
    }
    notes.push(
      'Counts fulfilled orders only, dated by when they were fulfilled — an order that has not shipped can still be cancelled. Revenue is before tax, less any discount.',
    );
    if (spread) {
      notes.push(
        `${spread} expense${spread === 1 ? '' : 's'} paid upfront are spread across the period they cover, so this will not match the total on the Expenses page.`,
      );
    }

    return {
      columns: [
        { field: 'line', title: '' },
        { field: 'amount', title: 'Amount', align: 'right', money: true },
      ],
      rows,
      // The bottom line is already the last row; repeating it as a footer
      // would just print "Total" under "Net profit".
      totals: null,
      period: this.period(q),
      emptyMessage: 'Nothing was fulfilled or spent in this period.',
      note: notes.join(' '),
    };
  }

  // ------------------------------------------------------------ expenses

  /**
   * Date-range clauses shared by both expense reports.
   *
   * spentAt is a date column, not a timestamp: an expense belongs to the
   * day the merchant says it was spent, so the range is compared as
   * plain dates and needs none of the timezone handling the order-based
   * reports do.
   */
  /**
   * The span an expense covers, defaulting to the day it was paid.
   *
   * A one-off has no coverage dates, so it collapses to a single day and
   * apportions to exactly its own amount — the same figure it produced
   * before prepaid existed.
   */
  private coverStart() {
    return sql`coalesce(${expenses.coversFrom}, ${expenses.spentAt})`;
  }

  private coverEnd() {
    return sql`coalesce(${expenses.coversTo}, ${expenses.spentAt})`;
  }

  /**
   * Expenses whose covered span overlaps the report window.
   *
   * Not `spent_at BETWEEN from AND to`: a year of rent paid last
   * September is an August expense too, and would otherwise vanish from
   * every month but the one it was paid in.
   */
  private expenseCoverageWindow(q: ReportQuery) {
    const clauses = [eq(expenses.companyId, q.companyId)];
    if (q.to) clauses.push(sql`${this.coverStart()} <= ${q.to}`);
    if (q.from) clauses.push(sql`${this.coverEnd()} >= ${q.from}`);
    if (q.storeId) {
      clauses.push(
        or(eq(expenses.storeId, q.storeId), isNull(expenses.storeId))!,
      );
    }
    return and(...clauses);
  }

  /**
   * The share of an expense that belongs to the report window.
   *
   * Days of overlap over days covered. A one-off is 1/1 of itself; a
   * ₦2.4M year of rent read over one month is roughly a twelfth. Without
   * this, Nigerian shop rent — paid a year or two upfront — put its whole
   * amount in one month's P&L and left eleven flattering ones after it.
   *
   * An unbounded report window (no from/to) apportions nothing: every
   * covered day is inside it, so each expense contributes in full.
   */
  private apportioned(q: ReportQuery) {
    if (!q.from || !q.to) return sql`${expenses.amount}`;

    const start = this.coverStart();
    const end = this.coverEnd();

    return sql`
      ${expenses.amount}
      * (
        (
          least(${end}, ${q.to}::date)
          - greatest(${start}, ${q.from}::date)
          + 1
        )::numeric
        / (${end} - ${start} + 1)
      )
    `;
  }

  private expenseWindow(q: ReportQuery) {
    const clauses = [eq(expenses.companyId, q.companyId)];
    if (q.from) clauses.push(gte(expenses.spentAt, q.from));
    if (q.to) clauses.push(lte(expenses.spentAt, q.to));
    // Store's own spending plus anything recorded company-wide, matching
    // how the expenses list scopes itself — a P&L that dropped the
    // company-wide costs would overstate profit.
    if (q.storeId) {
      clauses.push(
        or(eq(expenses.storeId, q.storeId), isNull(expenses.storeId))!,
      );
    }
    return and(...clauses);
  }

  /**
   * What the business spent, grouped by category.
   *
   * The summary a merchant actually wants at month end: which categories
   * are eating the money, biggest first. Share of total is included
   * because the ranking alone does not say whether the top line is a
   * third of spending or a twentieth.
   */
  async expenseSummary(q: ReportQuery): Promise<ReportData> {
    const rows = await this.drizzle
      .select({
        category: sql<string>`coalesce(${expenseCategories.name}, 'Uncategorised')`,
        count: sql<string>`count(*)`,
        amount: sql<string>`sum(${expenses.amount})`,
      })
      .from(expenses)
      .leftJoin(
        expenseCategories,
        eq(expenses.categoryId, expenseCategories.id),
      )
      .where(this.expenseWindow(q))
      .groupBy(expenseCategories.name)
      .orderBy(desc(sql`sum(${expenses.amount})`));

    const mapped = rows.map((r) => ({
      category: r.category,
      count: Number(r.count ?? 0),
      amount: Number(r.amount ?? 0),
    }));

    const total = mapped.reduce((s, r) => s + r.amount, 0);

    return {
      columns: [
        { field: 'category', title: 'Category' },
        { field: 'count', title: 'Entries', align: 'right' },
        { field: 'amount', title: 'Spent', align: 'right', money: true },
        { field: 'share', title: 'Share', align: 'right' },
      ],
      rows: mapped.map((r) => ({
        ...r,
        // Computed after the total is known, so the column is a share of
        // the period rather than of each row.
        share: total > 0 ? `${((r.amount / total) * 100).toFixed(1)}%` : '—',
      })),
      totals: {
        category: 'Total',
        count: mapped.reduce((s, r) => s + r.count, 0),
        amount: total,
        share: total > 0 ? '100.0%' : '—',
      },
      period: this.period(q),
      emptyMessage: 'Nothing was recorded as spent in this period.',
    };
  }

  /** Every expense in the period, newest first. */
  async expenseDetails(q: ReportQuery): Promise<ReportData> {
    const rows = await this.drizzle
      .select({
        spentAt: expenses.spentAt,
        category: sql<string>`coalesce(${expenseCategories.name}, 'Uncategorised')`,
        supplier: sql<string>`coalesce(${suppliers.name}, '—')`,
        note: sql<string>`coalesce(${expenses.note}, '')`,
        amount: expenses.amount,
      })
      .from(expenses)
      .leftJoin(
        expenseCategories,
        eq(expenses.categoryId, expenseCategories.id),
      )
      .leftJoin(suppliers, eq(expenses.supplierId, suppliers.id))
      .where(this.expenseWindow(q))
      .orderBy(desc(expenses.spentAt), desc(expenses.createdAt));

    const mapped = rows.map((r) => ({
      spentAt: r.spentAt,
      category: r.category,
      supplier: r.supplier,
      note: r.note,
      amount: Number(r.amount ?? 0),
    }));

    return {
      columns: [
        { field: 'spentAt', title: 'Date' },
        { field: 'category', title: 'Category' },
        { field: 'supplier', title: 'Supplier' },
        { field: 'note', title: 'Note' },
        { field: 'amount', title: 'Amount', align: 'right', money: true },
      ],
      rows: mapped,
      totals: {
        spentAt: 'Total',
        category: '',
        supplier: '',
        note: '',
        amount: mapped.reduce((s, r) => s + r.amount, 0),
      },
      period: this.period(q),
      emptyMessage: 'Nothing was recorded as spent in this period.',
    };
  }

  /** Who bought, ranked by spend. */
  async salesByCustomer(q: ReportQuery): Promise<ReportData> {
    const rows = await this.drizzle
      .select({
        // Aggregated because the grouping key is the coalesce below, not
        // this column — Postgres rejects a bare reference to it. Every row
        // in a group shares the same id, so max() is just a way to read it.
        customerId: sql<string | null>`max(${invoices.customerId}::text)`,
        customer: sql<string>`max(${CUSTOMER_LABEL})`,
        count: sql<string>`count(*)`,
        gross: sql<string>`sum(${invoices.subtotalMinor})`,
        // Invoice-level discount, which is not the same thing as a
        // discount code redemption — an invoice can be discounted by
        // hand with no code involved. Shown as its own column so the
        // two are never conflated.
        discount: sql<string>`sum(${invoices.discountMinor})`,
        net: sql<string>`sum(${invoices.subtotalMinor} - ${invoices.discountMinor})`,
        tax: sql<string>`sum(${invoices.taxMinor})`,
        total: sql<string>`sum(${invoices.totalMinor})`,
      })
      .from(invoices)
      .leftJoin(customers, eq(invoices.customerId, customers.id))
      .where(this.invoiceWindow(q, 'invoice'))
      // Must repeat the whole label expression: Postgres cannot group by
      // a select alias. Grouping on the resolved name rather than the raw
      // snapshot jsonb keeps one row per customer even when two invoices
      // carry different snapshot details.
      // Grouped by customer id where there is one, falling back to the
      // resolved name. Name-only grouping split the same customer across
      // rows whenever the snapshot spelling differed ("MARY UDOH" vs
      // "Mary Udoh"), which divided their balance in two. Some invoices
      // still have a null customer_id (their customer was deleted), so
      // the name remains the fallback rather than the primary key.
      .groupBy(sql`coalesce(${invoices.customerId}::text, ${CUSTOMER_LABEL})`)
      .orderBy(desc(sql`sum(${invoices.totalMinor})`));

    const orderRows = await this.drizzle
      .select({
        customerId: sql<string | null>`max(${orders.customerId}::text)`,
        customer: sql<string>`max(${ORDER_CUSTOMER_LABEL})`,
        count: sql<string>`count(*)`,
        gross: sql<string>`sum(${orderMinor(orders.subtotal)})`,
        discount: sql<string>`sum(${orderMinor(orders.discountTotal)})`,
        net: sql<string>`sum(${orderMinor(sql`${orders.subtotal} - ${orders.discountTotal}`)})`,
        tax: sql<string>`sum(${orderMinor(orders.taxTotal)})`,
        total: sql<string>`sum(${orderMinor(orders.total)})`,
      })
      .from(orders)
      .leftJoin(customers, eq(orders.customerId, customers.id))
      .where(this.ordersWithoutInvoice(q))
      .groupBy(
        sql`coalesce(${orders.customerId}::text, ${ORDER_CUSTOMER_LABEL})`,
      );

    const toRow = (r: (typeof rows)[number]) => ({
      customerId: r.customerId ?? '',
      customer: r.customer,
      count: Number(r.count),
      gross: toMajor(r.gross),
      discount: toMajor(r.discount),
      net: toMajor(r.net),
      tax: toMajor(r.tax),
      total: toMajor(r.total),
    });
    // One row per customer across their invoices and invoice-less orders.
    const mapped = mergeRows(
      [...rows.map(toRow), ...orderRows.map(toRow)],
      (r) => r.customerId || `name:${r.customer}`,
      ['count', 'gross', 'discount', 'net', 'tax', 'total'],
    ).sort((a, b) => b.total - a.total);

    return {
      columns: [
        CUSTOMER_COLUMN,
        // Invoices, plus orders sold with no invoice.
        { field: 'count', title: 'Sales', align: 'right' },
        { field: 'gross', title: 'Gross', align: 'right', money: true },
        { field: 'discount', title: 'Discount', align: 'right', money: true },
        { field: 'net', title: 'Net', align: 'right', money: true },
        { field: 'tax', title: 'Tax', align: 'right', money: true },
        { field: 'total', title: 'Total', align: 'right', money: true },
      ],
      rows: mapped,
      totals: {
        customer: 'Total',
        count: mapped.reduce((s, r) => s + r.count, 0),
        gross: mapped.reduce((s, r) => s + r.gross, 0),
        discount: mapped.reduce((s, r) => s + r.discount, 0),
        net: mapped.reduce((s, r) => s + r.net, 0),
        tax: mapped.reduce((s, r) => s + r.tax, 0),
        total: mapped.reduce((s, r) => s + r.total, 0),
      },
      period: this.period(q),
      emptyMessage: 'Nothing was sold to a customer in this period.',
    };
  }

  // ------------------------------------------------------------ returns

  /** Returns logged in the period, not declined or cancelled. */
  private returnsWindow(q: ReportQuery) {
    const clauses = [
      eq(returns.companyId, q.companyId),
      inArray(returns.status, ['requested', 'open', 'closed']),
    ];
    if (q.from) clauses.push(gte(returns.createdAt, new Date(q.from)));
    if (q.to) clauses.push(lte(returns.createdAt, new Date(q.to)));
    if (q.storeId) clauses.push(eq(returns.storeId, q.storeId));
    return and(...clauses);
  }

  /**
   * Returns in the period, by what the customer got for them: a refund,
   * store credit, an exchange, nothing, or not decided yet. The note
   * gives the return rate against what sold in the same period.
   */
  async returnsSummary(q: ReportQuery): Promise<ReportData> {
    const rows = await this.drizzle
      .select({
        resolution: returnItems.resolution,
        returns: sql<string>`count(distinct ${returns.id})`,
        units: sql<string>`coalesce(sum(${returnItems.quantity}), 0)`,
        value: sql<string>`coalesce(sum(${RETURNED_VALUE_MINOR}), 0)`,
      })
      .from(returnItems)
      .innerJoin(returns, eq(returns.id, returnItems.returnId))
      .innerJoin(orderItems, eq(orderItems.id, returnItems.orderItemId))
      .where(this.returnsWindow(q))
      .groupBy(returnItems.resolution);

    const [all] = await this.drizzle
      .select({ returns: sql<string>`count(distinct ${returns.id})` })
      .from(returns)
      .where(this.returnsWindow(q));

    // What sold in the same period, for the return rate.
    const soldClauses = [
      eq(orders.companyId, q.companyId),
      inArray(orders.status, [...SOLD_ORDER_STATUSES, 'refunded']),
    ];
    if (q.from) soldClauses.push(gte(orders.createdAt, new Date(q.from)));
    if (q.to) soldClauses.push(lte(orders.createdAt, new Date(q.to)));
    if (q.storeId) soldClauses.push(eq(orders.storeId, q.storeId));
    const [sold] = await this.drizzle
      .select({
        units: sql<string>`coalesce(sum(${orderItems.quantity}), 0)`,
        value: sql<string>`coalesce(sum(${orderItems.quantity} * coalesce(nullif(${orderItems.unitPriceMinor}, 0), round(${orderItems.unitPrice} * 100))), 0)`,
      })
      .from(orderItems)
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .where(and(...soldClauses));

    const order = ['refund', 'store_credit', 'exchange', 'none', 'pending'];
    const mapped = rows
      .map((r) => {
        const key = r.resolution ?? 'pending';
        return {
          key,
          resolution: RESOLUTION_LABEL[key] ?? key,
          returns: Number(r.returns ?? 0),
          units: Number(r.units ?? 0),
          value: toMajor(r.value),
        };
      })
      .sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
    const totalValue = mapped.reduce((s, r) => s + r.value, 0);
    const totalUnits = mapped.reduce((s, r) => s + r.units, 0);
    const pct = (part: number, whole: number) =>
      whole > 0 ? `${Math.round((part / whole) * 1000) / 10}%` : '—';

    const soldUnits = Number(sold?.units ?? 0);
    const soldValue = toMajor(sold?.value);
    const naira = (n: number) =>
      `₦${n.toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;

    return {
      columns: [
        { field: 'resolution', title: 'Customer got' },
        { field: 'returns', title: 'Returns', align: 'right' },
        { field: 'units', title: 'Units', align: 'right' },
        { field: 'value', title: 'Value', align: 'right', money: true },
        { field: 'share', title: 'Share of value', align: 'right' },
      ],
      rows: mapped.map(({ key: _key, ...r }) => ({
        ...r,
        share: pct(r.value, totalValue),
      })),
      totals: {
        resolution: 'Total',
        returns: Number(all?.returns ?? 0),
        units: totalUnits,
        value: totalValue,
        share: mapped.length ? '100%' : '',
      },
      period: this.period(q),
      note:
        mapped.length && soldUnits > 0
          ? `Return rate: ${totalUnits.toLocaleString('en-NG')} of ${soldUnits.toLocaleString('en-NG')} items sold in the period (${pct(totalUnits, soldUnits)}), ${naira(totalValue)} of ${naira(soldValue)} (${pct(totalValue, soldValue)}).`
          : undefined,
      emptyMessage: 'Nothing was returned in this period.',
    };
  }

  /**
   * Why items come back: each reason given (a line's own, else the
   * return's), ranked by units. Reasons are typed by staff, so ones that
   * differ only in capitals count together.
   */
  async returnReasons(q: ReportQuery): Promise<ReportData> {
    const reason = sql<string>`coalesce(nullif(trim(${returnItems.reason}), ''), nullif(trim(${returns.reason}), ''), 'No reason given')`;
    const rows = await this.drizzle
      .select({
        reason: sql<string>`min(${reason})`,
        returns: sql<string>`count(distinct ${returns.id})`,
        units: sql<string>`coalesce(sum(${returnItems.quantity}), 0)`,
        value: sql<string>`coalesce(sum(${RETURNED_VALUE_MINOR}), 0)`,
      })
      .from(returnItems)
      .innerJoin(returns, eq(returns.id, returnItems.returnId))
      .innerJoin(orderItems, eq(orderItems.id, returnItems.orderItemId))
      .where(this.returnsWindow(q))
      .groupBy(sql`lower(${reason})`)
      .orderBy(desc(sql`sum(${returnItems.quantity})`));

    const mapped = rows.map((r) => ({
      reason: r.reason,
      returns: Number(r.returns ?? 0),
      units: Number(r.units ?? 0),
      value: toMajor(r.value),
    }));
    const totalUnits = mapped.reduce((s, r) => s + r.units, 0);

    return {
      columns: [
        { field: 'reason', title: 'Reason' },
        { field: 'returns', title: 'Returns', align: 'right' },
        { field: 'units', title: 'Units', align: 'right' },
        { field: 'value', title: 'Value', align: 'right', money: true },
        { field: 'share', title: 'Share of units', align: 'right' },
      ],
      rows: mapped.map((r) => ({
        ...r,
        share:
          totalUnits > 0
            ? `${Math.round((r.units / totalUnits) * 1000) / 10}%`
            : '—',
      })),
      totals: {
        reason: 'Total',
        returns: '',
        units: totalUnits,
        value: mapped.reduce((s, r) => s + r.value, 0),
        share: mapped.length ? '100%' : '',
      },
      period: this.period(q),
      emptyMessage: 'Nothing was returned in this period.',
    };
  }

  // ----------------------------------------------------------- payments

  /**
   * Money actually received, by payment date.
   *
   * Dated on receivedAt rather than the invoice date: this report answers
   * "what came in this month", which is a cash question, not a sales one.
   */
  /**
   * The payments both payment reports count: settled, in the period, in
   * the store. Needs invoices and orders joined.
   */
  private receivedClauses(q: ReportQuery) {
    const clauses = [
      eq(payments.companyId, q.companyId),
      // 'succeeded' is the enum's settled state — there is no 'confirmed'.
      eq(payments.status, 'succeeded' as never),
      // Paid with store credit: the money came in when the credit was
      // first paid, so counting it again would double it.
      // Nor items returned on an exchange: no money came in.
      sql`${payments.method}::text not in ('store_credit', 'exchange_credit')`,
    ];
    if (q.from) clauses.push(gte(payments.receivedAt, new Date(q.from)));
    if (q.to) clauses.push(lte(payments.receivedAt, new Date(q.to)));
    if (q.storeId) {
      // Through the invoice first: payments.storeId is null on most
      // payments taken in SalesCenta (81 of 85 when this was written), and
      // the invoice a payment settles carries the store the money belongs
      // to. A payment with no invoice falls back to its own store, then
      // its order's: the Shopify history imported for LSA home (payments
      // on orders, no invoices) was missing from the report entirely.
      clauses.push(
        sql`coalesce(${invoices.storeId}, ${payments.storeId}, ${orders.storeId}) = ${q.storeId}`,
      );
    }
    return clauses;
  }

  /**
   * Each payment with the location its money was taken at (see
   * PAYMENT_LOCATION); filtered to a location, only that location's.
   */
  async paymentsReceived(q: ReportQuery): Promise<ReportData> {
    const clauses = this.receivedClauses(q);
    if (q.locationId) {
      clauses.push(sql`${PAYMENT_LOCATION} = ${q.locationId}::uuid`);
    }

    const rows = await this.drizzle
      .select({
        date: sql<string>`${this.day(payments.receivedAt, q)}`,
        method: payments.method,
        account: bankAccounts.label,
        customerId: sql<
          string | null
        >`coalesce(${invoices.customerId}, ${orders.customerId})`,
        customer: CUSTOMER_LABEL,
        // The order's number when the payment settles no invoice.
        invoiceNumber: sql<string>`coalesce(${invoices.number}, ${orders.orderNumber}, '—')`,
        locationId: inventoryLocations.id,
        location: inventoryLocations.name,
        amount: payments.amountMinor,
      })
      .from(payments)
      .leftJoin(invoices, eq(payments.invoiceId, invoices.id))
      .leftJoin(
        orders,
        and(
          eq(orders.id, payments.orderId),
          eq(orders.companyId, payments.companyId),
        ),
      )
      .leftJoin(
        customers,
        eq(
          customers.id,
          sql`coalesce(${invoices.customerId}, ${orders.customerId})`,
        ),
      )
      .leftJoin(
        bankAccounts,
        and(
          eq(bankAccounts.id, payments.bankAccountId),
          eq(bankAccounts.companyId, payments.companyId),
        ),
      )
      .leftJoin(
        inventoryLocations,
        and(
          eq(inventoryLocations.companyId, payments.companyId),
          sql`${inventoryLocations.id} = ${PAYMENT_LOCATION}`,
        ),
      )
      .where(and(...clauses))
      .orderBy(desc(payments.receivedAt));

    const mapped = rows.map((r) => ({
      date: String(r.date ?? ''),
      method: humanLabel(r.method),
      account: r.account ?? '—',
      customerId: r.customerId ?? '',
      customer: r.customer,
      invoiceNumber: r.invoiceNumber,
      locationId: r.locationId ?? '',
      location: (r.location ?? '').trim() || '—',
      amount: toMajor(r.amount),
    }));

    return {
      columns: [
        { field: 'date', title: 'Date' },
        { field: 'location', title: 'Location' },
        { field: 'method', title: 'Method' },
        { field: 'account', title: 'Received into' },
        CUSTOMER_COLUMN,
        { field: 'invoiceNumber', title: 'Invoice / order' },
        { field: 'amount', title: 'Amount', align: 'right', money: true },
      ],
      rows: mapped,
      totals: {
        date: 'Total',
        location: '',
        method: '',
        account: '',
        customer: '',
        invoiceNumber: '',
        amount: mapped.reduce((s, r) => s + r.amount, 0),
      },
      period: this.period(q),
      emptyMessage: q.locationId
        ? 'No payments were received at this location in this period.'
        : 'No payments were received in this period.',
    };
  }

  /**
   * Money received, by the account it went into.
   *
   * For reconciling: each account's lines should match its statement for
   * the period. Card and transfer are separate lines because they're
   * checked against different records (the POS machine's settlements, the
   * bank's transfer credits). Money that never lands in one of the
   * merchant's accounts gets its own line, cash and online payments
   * (paid out by Paystack or Stripe), so the total agrees with Payments
   * Received.
   */
  async paymentsByAccount(q: ReportQuery): Promise<ReportData> {
    const rows = await this.drizzle
      .select({
        bankAccountId: payments.bankAccountId,
        label: bankAccounts.label,
        bankName: bankAccounts.bankName,
        accountNumber: bankAccounts.accountNumber,
        method: payments.method,
        count: sql<number>`count(*)::int`,
        amount: sql<string>`sum(${payments.amountMinor})`,
      })
      .from(payments)
      .leftJoin(invoices, eq(payments.invoiceId, invoices.id))
      .leftJoin(
        orders,
        and(
          eq(orders.id, payments.orderId),
          eq(orders.companyId, payments.companyId),
        ),
      )
      .leftJoin(
        bankAccounts,
        and(
          eq(bankAccounts.id, payments.bankAccountId),
          eq(bankAccounts.companyId, payments.companyId),
        ),
      )
      .where(and(...this.receivedClauses(q)))
      .groupBy(
        payments.bankAccountId,
        bankAccounts.label,
        bankAccounts.bankName,
        bankAccounts.accountNumber,
        payments.method,
      );

    const methodLine = (method: string) =>
      method === 'pos' || method === 'card_manual'
        ? 'Card'
        : method === 'bank_transfer'
          ? 'Bank Transfer'
          : method === 'gateway'
            ? 'Online'
            : humanLabel(method);

    // Accounts first, by name; then money outside them; then what's
    // missing an account, which is the line to chase.
    type Line = {
      order: number;
      account: string;
      bank: string;
      method: string;
      payments: number;
      amountMinor: number;
    };
    const lines = new Map<string, Line>();
    let unrecordedMinor = 0;

    for (const r of rows) {
      const method = methodLine(String(r.method));
      const minor = Number(r.amount ?? 0);
      let key: string;
      let base: Omit<Line, 'method' | 'payments' | 'amountMinor'>;

      if (r.bankAccountId && r.label) {
        key = r.bankAccountId;
        base = {
          order: 0,
          account: r.label,
          bank: [
            r.bankName,
            r.accountNumber ? `••••${String(r.accountNumber).slice(-4)}` : null,
          ]
            .filter(Boolean)
            .join(' '),
        };
      } else if (r.method === 'cash') {
        key = 'cash';
        base = { order: 1, account: 'Cash', bank: '—' };
      } else if (r.method === 'gateway') {
        key = 'online';
        base = { order: 2, account: 'Online payouts', bank: '—' };
      } else {
        key = 'none';
        base = { order: 3, account: 'No account recorded', bank: '—' };
        unrecordedMinor += minor;
      }

      const lineKey = `${key}|${method}`;
      const line = lines.get(lineKey) ?? {
        ...base,
        method,
        payments: 0,
        amountMinor: 0,
      };
      line.payments += Number(r.count ?? 0);
      line.amountMinor += minor;
      lines.set(lineKey, line);
    }

    const sorted = [...lines.values()].sort(
      (a, b) =>
        a.order - b.order ||
        a.account.localeCompare(b.account) ||
        a.method.localeCompare(b.method),
    );
    const mapped = sorted.map((l) => ({
      account: l.account,
      bank: l.bank,
      method: l.method,
      payments: l.payments,
      amount: toMajor(l.amountMinor),
    }));

    return {
      columns: [
        { field: 'account', title: 'Received into' },
        { field: 'bank', title: 'Bank' },
        { field: 'method', title: 'Method' },
        { field: 'payments', title: 'Payments', align: 'right' },
        { field: 'amount', title: 'Amount', align: 'right', money: true },
      ],
      rows: mapped,
      totals: {
        account: 'Total',
        bank: '',
        method: '',
        payments: mapped.reduce((s, r) => s + r.payments, 0),
        amount: mapped.reduce((s, r) => s + r.amount, 0),
      },
      period: this.period(q),
      emptyMessage: 'No payments were received in this period.',
      ...(unrecordedMinor > 0 && {
        note: 'Some card and transfer payments have no account recorded, most likely from before accounts were tracked. Record Payment now asks which account money went into.',
      }),
    };
  }

  /**
   * How long invoices take to be paid.
   *
   * Measured from issue to the allocation that settled the invoice, over
   * invoices fully paid within the window. Invoices still outstanding are
   * excluded rather than counted as zero — they have no answer yet, and
   * including them would flatter the average.
   */
  async timeToGetPaid(q: ReportQuery): Promise<ReportData> {
    const clauses = [
      eq(invoices.companyId, q.companyId),
      eq(invoices.type, 'invoice' as never),
      eq(invoices.status, 'paid' as never),
    ];
    if (q.from) clauses.push(gte(invoices.issuedAt, new Date(q.from)));
    if (q.to) clauses.push(lte(invoices.issuedAt, new Date(q.to)));
    if (q.storeId) clauses.push(eq(invoices.storeId, q.storeId));
    if (q.customerId) clauses.push(eq(invoices.customerId, q.customerId));

    const rows = await this.drizzle
      .select({
        number: invoices.number,
        customerId: invoices.customerId,
        customer: CUSTOMER_LABEL,
        issued: sql<string>`${this.day(invoices.issuedAt, q)}`,
        settled: sql<string>`date(max(${paymentAllocations.createdAt}) at time zone ${sql.raw(`'${safeZone(q.timezone)}'`)})`,
        total: invoices.totalMinor,
        days: sql<string>`date_part('day', max(${paymentAllocations.createdAt}) - ${invoices.issuedAt})`,
      })
      .from(invoices)
      .innerJoin(
        paymentAllocations,
        eq(paymentAllocations.invoiceId, invoices.id),
      )
      .leftJoin(customers, eq(invoices.customerId, customers.id))
      .where(and(...clauses))
      .groupBy(
        invoices.id,
        invoices.number,
        invoices.issuedAt,
        invoices.totalMinor,
        customers.displayName,
        customers.companyName,
        customers.firstName,
        customers.lastName,
      )
      .orderBy(
        desc(
          sql`date_part('day', max(${paymentAllocations.createdAt}) - ${invoices.issuedAt})`,
        ),
      );

    const mapped = rows.map((r) => ({
      number: r.number ?? '—',
      customerId: r.customerId ?? '',
      customer: r.customer,
      issued: String(r.issued ?? ''),
      settled: String(r.settled ?? ''),
      total: toMajor(r.total),
      days: Math.max(0, Math.round(Number(r.days ?? 0))),
    }));

    // An average is the point of this report, so the footer carries the
    // mean rather than a sum of days, which would be meaningless.
    const avg = mapped.length
      ? Math.round(mapped.reduce((s, r) => s + r.days, 0) / mapped.length)
      : 0;

    return {
      columns: [
        { field: 'number', title: 'Invoice' },
        CUSTOMER_COLUMN,
        { field: 'issued', title: 'Issued' },
        { field: 'settled', title: 'Settled' },
        { field: 'total', title: 'Total', align: 'right', money: true },
        { field: 'days', title: 'Days to pay', align: 'right' },
      ],
      rows: mapped,
      totals: {
        number: 'Average',
        customer: '',
        issued: '',
        settled: '',
        total: mapped.reduce((s, r) => s + r.total, 0),
        days: avg,
      },
      period: this.period(q),
      emptyMessage: 'No invoices were fully paid in this period.',
    };
  }

  // ------------------------------------------------------- credit notes

  async creditNoteDetails(q: ReportQuery): Promise<ReportData> {
    const rows = await this.drizzle
      .select({
        number: invoices.number,
        date: sql<string>`${this.day(invoices.issuedAt, q)}`,
        customerId: invoices.customerId,
        customer: CUSTOMER_LABEL,
        status: invoices.status,
        total: invoices.totalMinor,
      })
      .from(invoices)
      .leftJoin(customers, eq(invoices.customerId, customers.id))
      .where(this.invoiceWindow(q, 'credit_note'))
      .orderBy(desc(invoices.issuedAt));

    const mapped = rows.map((r) => ({
      number: r.number ?? '—',
      date: String(r.date ?? ''),
      customerId: r.customerId ?? '',
      customer: r.customer,
      status: humanLabel(r.status),
      total: toMajor(r.total),
    }));

    return {
      columns: [
        { field: 'number', title: 'Credit note' },
        { field: 'date', title: 'Date' },
        CUSTOMER_COLUMN,
        { field: 'status', title: 'Status' },
        { field: 'total', title: 'Total', align: 'right', money: true },
      ],
      rows: mapped,
      totals: {
        number: 'Total',
        date: '',
        customer: '',
        status: '',
        total: mapped.reduce((s, r) => s + r.total, 0),
      },
      period: this.period(q),
      emptyMessage: 'No credit notes were issued in this period.',
    };
  }

  // ---------------------------------------------------------- discounts

  /**
   * Discounts actually given, per invoice.
   *
   * Reads invoices.discountMinor rather than discount_code_redemptions:
   * the redemptions table only knows about storefront code usage, while
   * an invoice can be discounted directly with no code involved. In
   * production the codes account for a small fraction of the money
   * actually discounted, so reporting redemptions understated it badly.
   */
  async discountUsage(q: ReportQuery): Promise<ReportData> {
    const rows = await this.drizzle
      .select({
        number: invoices.number,
        date: sql<string>`${this.day(invoices.issuedAt, q)}`,
        customerId: invoices.customerId,
        customer: CUSTOMER_LABEL,
        subtotal: invoices.subtotalMinor,
        discount: invoices.discountMinor,
        total: invoices.totalMinor,
      })
      .from(invoices)
      .leftJoin(customers, eq(invoices.customerId, customers.id))
      .where(
        and(
          this.invoiceWindow(q, 'invoice'),
          sql`${invoices.discountMinor} > 0`,
        ),
      )
      .orderBy(desc(invoices.discountMinor));

    const mapped = rows.map((r) => {
      const subtotal = toMajor(r.subtotal);
      const discount = toMajor(r.discount);
      return {
        number: r.number ?? '—',
        date: String(r.date ?? ''),
        customerId: r.customerId ?? '',
        customer: r.customer,
        subtotal,
        discount,
        // How deep the discount was, which is the question a merchant is
        // really asking when reviewing what was given away.
        rate: subtotal ? `${((discount / subtotal) * 100).toFixed(1)}%` : '—',
        total: toMajor(r.total),
      };
    });

    const totalSubtotal = mapped.reduce((s, r) => s + r.subtotal, 0);
    const totalDiscount = mapped.reduce((s, r) => s + r.discount, 0);

    return {
      columns: [
        CUSTOMER_COLUMN,
        { field: 'discount', title: 'Discount', align: 'right', money: true },
        { field: 'rate', title: 'Rate', align: 'right' },
        { field: 'number', title: 'Invoice' },
        { field: 'date', title: 'Date' },
        {
          field: 'subtotal',
          title: 'Before discount',
          align: 'right',
          money: true,
        },
        { field: 'total', title: 'Invoiced', align: 'right', money: true },
      ],
      rows: mapped,
      totals: {
        customer: 'Total',
        number: '',
        date: '',
        subtotal: totalSubtotal,
        discount: totalDiscount,
        rate: totalSubtotal
          ? `${((totalDiscount / totalSubtotal) * 100).toFixed(1)}%`
          : '—',
        total: mapped.reduce((s, r) => s + r.total, 0),
      },
      period: this.period(q),
      emptyMessage: 'No invoices were discounted in this period.',
    };
  }
}
