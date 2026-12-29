import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gte, inArray, lte, not, sql } from 'drizzle-orm';
import {
  neverStockedHere,
  notRemoved,
} from 'src/domains/commerce/inventory/stock-rows';
import { ADJUSTMENT_REASONS } from 'src/domains/commerce/inventory/adjustment-reasons';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  customers,
  inventoryItems,
  inventoryLocations,
  inventoryMovements,
  orderDispatches,
  orderItems,
  orders,
  invoices,
  products,
  productVariants,
} from 'src/infrastructure/drizzle/schema';
import type { ReportData, ReportQuery } from '../report-data.types';
import { safeZone } from '../report-zone';
import {
  dispatchDestination,
  humanLabel,
  transferStatusLabel,
} from '../report-labels';
import {
  IN_TRANSIT_LOCATION,
  daysBetween,
  loadInTransitLines,
  type InTransitLine,
} from '../in-transit';
import {
  MOVEMENT_BUCKETS,
  WALK_IN_CHANNELS,
  movementBucket,
  type MovementBucket,
} from '../movement-buckets';
import {
  CHANGES_ON_HAND,
  MOVEMENT_REFERENCE,
  RESERVATIONS_LEFT_OUT,
} from '../movement-reference';

const toMajor = (minor: unknown): number => Number(minor ?? 0) / 100;

/** Variant label: the product name, plus the variant when it adds anything. */
const ITEM_LABEL = sql<string>`concat_ws(' — ', ${products.name}, nullif(${productVariants.title}, ''))`;

/** A Stock Losses row as the queries return it. */
type LossRow = {
  reason: string;
  item: string | null;
  sku: string | null;
  location: string | null;
  unit_price: string | null;
  unit_cost: string | null;
  qty: string | number;
};

/** Stock Losses reasons, in the order the report lists them. */
const LOSS_REASONS: ReadonlyArray<[string, string]> = [
  ['damaged', ADJUSTMENT_REASONS.damaged.label],
  ['lost', ADJUSTMENT_REASONS.lost.label],
  ['own_use', ADJUSTMENT_REASONS.own_use.label],
  ['count_correction', ADJUSTMENT_REASONS.count_correction.label],
  ['written_off', 'Written off in transit'],
  ['other', ADJUSTMENT_REASONS.other.label],
  ['', 'No reason given'],
];

function lossReasonLabel(reason: string): string {
  return LOSS_REASONS.find(([k]) => k === reason)?.[1] ?? humanLabel(reason);
}

function lossReasonOrder(reason: string): number {
  const i = LOSS_REASONS.findIndex(([k]) => k === reason);
  return i === -1 ? LOSS_REASONS.length : i;
}

/**
 * Inventory, catalogue and invoice tables.
 *
 * The on-screen half of the reports that already had file exports, plus
 * the stock reports. Stock figures are snapshots — they describe now, not
 * a period — so those ignore the date range rather than pretending to
 * apply it.
 */
@Injectable()
export class OperationsReportService {
  constructor(@Inject(DRIZZLE) private readonly drizzle: db) {}

  /**
   * A day expression in the report's own timezone.
   *
   * Timestamps are absolute instants, so grouping them raw buckets by UTC
   * day — a movement at 00:30 in Lagos would be dated to the previous day
   * while still sitting inside a range that starts at local midnight.
   */
  private day(column: unknown, q: ReportQuery) {
    return sql<string>`date(${column} at time zone ${sql.raw(`'${safeZone(q.timezone)}'`)})`;
  }

  // ---------------------------------------------------------- inventory

  /** What is on hand, per variant per location. */
  async stockSnapshotData(q: ReportQuery): Promise<ReportData> {
    const clauses = [
      eq(inventoryItems.companyId, q.companyId),
      not(neverStockedHere),
      notRemoved,
    ];
    if (q.storeId) clauses.push(eq(inventoryItems.storeId, q.storeId));
    if (q.locationId) clauses.push(eq(inventoryItems.locationId, q.locationId));

    const rows = await this.drizzle
      .select({
        item: ITEM_LABEL,
        sku: productVariants.sku,
        location: inventoryLocations.name,
        available: inventoryItems.available,
        reserved: inventoryItems.reserved,
        safetyStock: inventoryItems.safetyStock,
      })
      .from(inventoryItems)
      .leftJoin(
        productVariants,
        eq(inventoryItems.productVariantId, productVariants.id),
      )
      .leftJoin(products, eq(productVariants.productId, products.id))
      .leftJoin(
        inventoryLocations,
        eq(inventoryItems.locationId, inventoryLocations.id),
      )
      .where(and(...clauses))
      .orderBy(ITEM_LABEL);

    const mapped = rows.map((r) => ({
      item: r.item ?? '—',
      sku: r.sku ?? '—',
      location: r.location ?? '—',
      available: Number(r.available ?? 0),
      reserved: Number(r.reserved ?? 0),
      // What can actually be sold, which is the number a buyer wants.
      sellable: Number(r.available ?? 0) - Number(r.reserved ?? 0),
    }));

    // Stock on the road between locations, so the total is all of it.
    // Left out when one location is asked for: it isn't at any.
    const inTransit = q.locationId ? [] : await this.inTransitByItem(q);
    mapped.push(
      ...inTransit.map((l) => ({
        item: l.item,
        sku: l.sku || '—',
        location: IN_TRANSIT_LOCATION,
        available: l.outstanding,
        reserved: 0,
        sellable: 0,
      })),
    );

    return {
      columns: [
        { field: 'item', title: 'Item' },
        { field: 'sku', title: 'SKU' },
        { field: 'location', title: 'Location' },
        { field: 'available', title: 'Available', align: 'right' },
        { field: 'reserved', title: 'Reserved', align: 'right' },
        { field: 'sellable', title: 'Sellable', align: 'right' },
      ],
      rows: mapped,
      totals: {
        item: 'Total',
        sku: '',
        location: '',
        available: mapped.reduce((s, r) => s + r.available, 0),
        reserved: mapped.reduce((s, r) => s + r.reserved, 0),
        sellable: mapped.reduce((s, r) => s + r.sellable, 0),
      },
      period: null,
      asOf: new Date().toISOString().slice(0, 10),
      emptyMessage: 'No stock is being tracked yet.',
      note: inTransit.length
        ? `"${IN_TRANSIT_LOCATION}" lines are on the road between locations: counted in the total, not sellable until they arrive.`
        : undefined,
    };
  }

  /**
   * Stock in transit summed per item across transfers, for the stock
   * reports' "In transit" lines.
   */
  private async inTransitByItem(q: ReportQuery) {
    const byItem = new Map<string, InTransitLine>();
    for (const l of await loadInTransitLines(this.drizzle, q)) {
      const key = `${l.item}|${l.sku}`;
      const seen = byItem.get(key);
      if (seen) seen.outstanding += l.outstanding;
      else byItem.set(key, { ...l });
    }
    return [...byItem.values()].sort((a, b) => a.item.localeCompare(b.item));
  }

  /** Items at or below their safety stock — the reorder list. */
  async lowStockData(q: ReportQuery): Promise<ReportData> {
    const clauses = [
      eq(inventoryItems.companyId, q.companyId),
      sql`${inventoryItems.available} <= ${inventoryItems.safetyStock}`,
      not(neverStockedHere),
      notRemoved,
    ];
    if (q.storeId) clauses.push(eq(inventoryItems.storeId, q.storeId));
    if (q.locationId) clauses.push(eq(inventoryItems.locationId, q.locationId));

    const rows = await this.drizzle
      .select({
        item: ITEM_LABEL,
        sku: productVariants.sku,
        location: inventoryLocations.name,
        available: inventoryItems.available,
        safetyStock: inventoryItems.safetyStock,
      })
      .from(inventoryItems)
      .leftJoin(
        productVariants,
        eq(inventoryItems.productVariantId, productVariants.id),
      )
      .leftJoin(products, eq(productVariants.productId, products.id))
      .leftJoin(
        inventoryLocations,
        eq(inventoryItems.locationId, inventoryLocations.id),
      )
      .where(and(...clauses))
      .orderBy(inventoryItems.available);

    const mapped = rows.map((r) => ({
      item: r.item ?? '—',
      sku: r.sku ?? '—',
      location: r.location ?? '—',
      available: Number(r.available ?? 0),
      safetyStock: Number(r.safetyStock ?? 0),
      shortfall: Number(r.safetyStock ?? 0) - Number(r.available ?? 0),
    }));

    return {
      columns: [
        { field: 'item', title: 'Item' },
        { field: 'sku', title: 'SKU' },
        { field: 'location', title: 'Location' },
        { field: 'available', title: 'Available', align: 'right' },
        { field: 'safetyStock', title: 'Safety stock', align: 'right' },
        { field: 'shortfall', title: 'Shortfall', align: 'right' },
      ],
      rows: mapped,
      totals: null,
      period: null,
      asOf: new Date().toISOString().slice(0, 10),
      emptyMessage: 'Nothing is below its safety stock level.',
    };
  }

  /** Every change to stock on hand in the period, newest first. */
  async stockMovementsData(q: ReportQuery): Promise<ReportData> {
    const clauses = [
      eq(inventoryMovements.companyId, q.companyId),
      CHANGES_ON_HAND,
    ];
    if (q.from)
      clauses.push(gte(inventoryMovements.createdAt, new Date(q.from)));
    if (q.to) clauses.push(lte(inventoryMovements.createdAt, new Date(q.to)));
    if (q.storeId) clauses.push(eq(inventoryMovements.storeId, q.storeId));
    if (q.locationId)
      clauses.push(eq(inventoryMovements.locationId, q.locationId));

    const rows = await this.drizzle
      .select({
        date: this.day(inventoryMovements.createdAt, q),
        item: ITEM_LABEL,
        sku: productVariants.sku,
        location: inventoryLocations.name,
        type: inventoryMovements.type,
        delta: inventoryMovements.deltaAvailable,
        reference: MOVEMENT_REFERENCE,
        note: inventoryMovements.note,
      })
      .from(inventoryMovements)
      .leftJoin(
        productVariants,
        eq(inventoryMovements.productVariantId, productVariants.id),
      )
      .leftJoin(products, eq(productVariants.productId, products.id))
      .leftJoin(
        inventoryLocations,
        eq(inventoryMovements.locationId, inventoryLocations.id),
      )
      .where(and(...clauses))
      .orderBy(desc(inventoryMovements.createdAt));

    const mapped = rows.map((r) => ({
      date: String(r.date ?? ''),
      item: r.item ?? '—',
      sku: r.sku ?? '—',
      location: r.location ?? '—',
      type: humanLabel(r.type),
      delta: Number(r.delta ?? 0),
      reference: r.reference ?? '',
      note: r.note ?? '',
    }));

    return {
      columns: [
        { field: 'date', title: 'Date' },
        { field: 'item', title: 'Item' },
        { field: 'sku', title: 'SKU' },
        { field: 'location', title: 'Location' },
        { field: 'type', title: 'Type' },
        { field: 'delta', title: 'Change', align: 'right' },
        { field: 'reference', title: 'Reference' },
        { field: 'note', title: 'Note' },
      ],
      rows: mapped,
      totals: {
        date: 'Net change',
        item: '',
        sku: '',
        location: '',
        type: '',
        delta: mapped.reduce((s, r) => s + r.delta, 0),
        reference: '',
        note: '',
      },
      period: q.from && q.to ? { from: q.from, to: q.to } : null,
      emptyMessage: 'No stock moved in this period.',
      note: mapped.length ? RESERVATIONS_LEFT_OUT : undefined,
    };
  }

  // ---------------------------------------------------------- catalogue

  /** The catalogue as a table: what exists, at what price. */
  async productsData(q: ReportQuery): Promise<ReportData> {
    const clauses = [eq(productVariants.companyId, q.companyId)];
    if (q.storeId) clauses.push(eq(productVariants.storeId, q.storeId));

    const rows = await this.drizzle
      .select({
        product: products.name,
        variant: productVariants.title,
        sku: productVariants.sku,
        barcode: productVariants.barcode,
        status: products.status,
        price: productVariants.regularPrice,
        salePrice: productVariants.salePrice,
      })
      .from(productVariants)
      .leftJoin(products, eq(productVariants.productId, products.id))
      .where(and(...clauses))
      .orderBy(products.name);

    const mapped = rows.map((r) => ({
      product: r.product ?? '—',
      variant: r.variant ?? '—',
      sku: r.sku ?? '—',
      barcode: r.barcode ?? '—',
      status: humanLabel(r.status),
      // Variant prices are decimals in major units, unlike billing.
      price: Number(r.price ?? 0),
      salePrice: r.salePrice ? Number(r.salePrice) : null,
    }));

    return {
      columns: [
        { field: 'product', title: 'Product' },
        { field: 'variant', title: 'Variant' },
        { field: 'sku', title: 'SKU' },
        { field: 'barcode', title: 'Barcode' },
        { field: 'status', title: 'Status' },
        { field: 'price', title: 'Price', align: 'right', money: true },
        {
          field: 'salePrice',
          title: 'Sale price',
          align: 'right',
          money: true,
        },
      ],
      rows: mapped,
      totals: null,
      period: null,
      asOf: new Date().toISOString().slice(0, 10),
      emptyMessage: 'No products have been created yet.',
    };
  }

  // ----------------------------------------------------------- invoices

  /** Every invoice issued in the period. */
  async invoiceDetailsData(q: ReportQuery): Promise<ReportData> {
    const clauses = [
      eq(invoices.companyId, q.companyId),
      eq(invoices.type, 'invoice' as never),
      inArray(invoices.status, ['issued', 'partially_paid', 'paid'] as never[]),
    ];
    if (q.from) clauses.push(gte(invoices.issuedAt, new Date(q.from)));
    if (q.to) clauses.push(lte(invoices.issuedAt, new Date(q.to)));
    if (q.storeId) clauses.push(eq(invoices.storeId, q.storeId));
    if (q.customerId) clauses.push(eq(invoices.customerId, q.customerId));

    const rows = await this.drizzle
      .select({
        number: invoices.number,
        issued: this.day(invoices.issuedAt, q),
        due: this.day(invoices.dueAt, q),
        // Snapshot first: invoices are written with customer_id null in
        // production, so joining first labels every row "Unknown".
        customerId: invoices.customerId,
        customer: sql<string>`coalesce(nullif(trim(${invoices.customerSnapshot} ->> 'name'), ''), nullif(trim(${customers.displayName}), ''), 'Unknown customer')`,
        status: invoices.status,
        total: invoices.totalMinor,
        paid: invoices.paidMinor,
        balance: invoices.balanceMinor,
      })
      .from(invoices)
      .leftJoin(customers, eq(invoices.customerId, customers.id))
      .where(and(...clauses))
      .orderBy(desc(invoices.issuedAt));

    const mapped = rows.map((r) => ({
      number: r.number ?? '—',
      issued: String(r.issued ?? ''),
      due: r.due ? String(r.due) : '—',
      customerId: r.customerId ?? '',
      customer: r.customer,
      status: humanLabel(r.status),
      total: toMajor(r.total),
      paid: toMajor(r.paid),
      balance: toMajor(r.balance),
    }));

    return {
      columns: [
        { field: 'number', title: 'Invoice' },
        { field: 'issued', title: 'Issued' },
        { field: 'due', title: 'Due' },
        {
          field: 'customer',
          title: 'Customer',
          linkTo: { hrefBase: '/customers', idField: 'customerId' },
        },
        { field: 'status', title: 'Status' },
        { field: 'total', title: 'Total', align: 'right', money: true },
        { field: 'paid', title: 'Paid', align: 'right', money: true },
        { field: 'balance', title: 'Balance', align: 'right', money: true },
      ],
      rows: mapped,
      totals: {
        number: 'Total',
        issued: '',
        due: '',
        customer: '',
        status: '',
        total: mapped.reduce((s, r) => s + r.total, 0),
        paid: mapped.reduce((s, r) => s + r.paid, 0),
        balance: mapped.reduce((s, r) => s + r.balance, 0),
      },
      period: q.from && q.to ? { from: q.from, to: q.to } : null,
      emptyMessage: 'No invoices were issued in this period.',
    };
  }

  /**
   * What the stock on hand is worth, two ways.
   *
   * Retail value is what it would sell for; cost value is what it cost to
   * buy. Both are shown rather than one replacing the other — a merchant
   * asking "how much stock am I holding?" usually means cost, but the
   * retail figure was here first and is what the export has always used.
   *
   * Variants with no cost price contribute nothing to the cost column
   * rather than counting as free stock, and the note says how many were
   * left out — the same rule the profit report uses.
   */
  async stockValuationData(q: ReportQuery): Promise<ReportData> {
    // As the export: stock on hand only, and none of deleted products or
    // variants, whose stock rows the admin leaves behind.
    const clauses = [
      eq(inventoryItems.companyId, q.companyId),
      not(neverStockedHere),
      sql`${inventoryItems.available} > 0`,
      sql`${products.deletedAt} IS NULL`,
      sql`${productVariants.deletedAt} IS NULL`,
    ];
    if (q.storeId) clauses.push(eq(inventoryItems.storeId, q.storeId));
    if (q.locationId) clauses.push(eq(inventoryItems.locationId, q.locationId));

    const rows = await this.drizzle
      .select({
        item: ITEM_LABEL,
        sku: productVariants.sku,
        location: inventoryLocations.name,
        available: inventoryItems.available,
        unitPrice: productVariants.regularPrice,
        unitCost: productVariants.costPrice,
      })
      .from(inventoryItems)
      .leftJoin(
        productVariants,
        eq(inventoryItems.productVariantId, productVariants.id),
      )
      .leftJoin(products, eq(productVariants.productId, products.id))
      .leftJoin(
        inventoryLocations,
        eq(inventoryItems.locationId, inventoryLocations.id),
      )
      .where(and(...clauses))
      .orderBy(ITEM_LABEL);

    let missingCost = 0;

    // Stock on the road between locations is stock the business holds,
    // so it's valued too, under its own "In transit" lines. Left out when
    // one location is asked for: it isn't at any.
    const inTransit = q.locationId ? [] : await this.inTransitByItem(q);

    const mapped = [
      ...rows.map((r) => ({
        item: r.item ?? '—',
        sku: r.sku ?? '—',
        location: r.location ?? '—',
        qty: Number(r.available ?? 0),
        price: Number(r.unitPrice ?? 0),
        cost: r.unitCost == null ? null : Number(r.unitCost),
      })),
      ...inTransit.map((l) => ({
        item: l.item,
        sku: l.sku || '—',
        location: IN_TRANSIT_LOCATION,
        qty: l.outstanding,
        price: l.unitPrice,
        cost: l.unitCost,
      })),
    ].map((r) => {
      if (r.cost == null && r.qty > 0) missingCost += 1;

      return {
        item: r.item,
        sku: r.sku,
        location: r.location,
        available: r.qty,
        unitPrice: r.price,
        value: r.qty * r.price,
        unitCost: r.cost,
        costValue: r.cost == null ? null : r.qty * r.cost,
      };
    });

    return {
      columns: [
        { field: 'item', title: 'Item' },
        { field: 'sku', title: 'SKU' },
        { field: 'location', title: 'Location' },
        { field: 'available', title: 'Available', align: 'right' },
        {
          field: 'unitPrice',
          title: 'Unit price',
          align: 'right',
          money: true,
        },
        { field: 'value', title: 'Retail value', align: 'right', money: true },
        {
          field: 'unitCost',
          title: 'Unit cost',
          align: 'right',
          money: true,
        },
        {
          field: 'costValue',
          title: 'Cost value',
          align: 'right',
          money: true,
        },
      ],
      rows: mapped,
      totals: {
        item: 'Total',
        sku: '',
        location: '',
        available: mapped.reduce((s, r) => s + r.available, 0),
        unitPrice: '',
        value: mapped.reduce((s, r) => s + r.value, 0),
        unitCost: '',
        // Only the rows that have a cost, so the total is what the known
        // stock cost rather than a figure diluted by unknowns.
        costValue: mapped.reduce((s, r) => s + (r.costValue ?? 0), 0),
      },
      period: null,
      asOf: new Date().toISOString().slice(0, 10),
      emptyMessage: 'No stock on hand here.',
      note:
        [
          inTransit.length
            ? `"${IN_TRANSIT_LOCATION}" lines are on the road between locations, valued with the rest.`
            : '',
          missingCost
            ? `${missingCost} item${missingCost === 1 ? '' : 's'} in stock have no cost price, so they are not counted in the cost value.`
            : '',
        ]
          .filter(Boolean)
          .join(' ') || undefined,
    };
  }

  /**
   * Stock that has not moved, and the cash it is tying up.
   *
   * "Not moved" means no inventory movement in the window; items with no
   * stock are excluded since there is nothing to free up.
   */
  async deadStockData(q: ReportQuery): Promise<ReportData> {
    const since = q.from
      ? new Date(q.from)
      : new Date(Date.now() - 30 * 86_400_000);

    const clauses = [
      eq(inventoryItems.companyId, q.companyId),
      sql`${inventoryItems.available} > 0`,
      sql`not exists (select 1 from ${inventoryMovements} m
        where m.product_variant_id = ${inventoryItems.productVariantId}
          and m.created_at >= ${since})`,
      notRemoved,
    ];
    if (q.storeId) clauses.push(eq(inventoryItems.storeId, q.storeId));

    const rows = await this.drizzle
      .select({
        item: ITEM_LABEL,
        sku: productVariants.sku,
        location: inventoryLocations.name,
        available: inventoryItems.available,
        unitPrice: productVariants.regularPrice,
        unitCost: productVariants.costPrice,
      })
      .from(inventoryItems)
      .leftJoin(
        productVariants,
        eq(inventoryItems.productVariantId, productVariants.id),
      )
      .leftJoin(products, eq(productVariants.productId, products.id))
      .leftJoin(
        inventoryLocations,
        eq(inventoryItems.locationId, inventoryLocations.id),
      )
      .where(and(...clauses))
      .orderBy(
        desc(
          sql`${inventoryItems.available} * coalesce(${productVariants.regularPrice}, 0)`,
        ),
      );

    const mapped = rows.map((r) => {
      const qty = Number(r.available ?? 0);
      const price = Number(r.unitPrice ?? 0);
      return {
        item: r.item ?? '—',
        sku: r.sku ?? '—',
        location: r.location ?? '—',
        available: qty,
        value: qty * price,
      };
    });

    return {
      columns: [
        { field: 'item', title: 'Item' },
        { field: 'sku', title: 'SKU' },
        { field: 'location', title: 'Location' },
        { field: 'available', title: 'Available', align: 'right' },
        { field: 'value', title: 'Tied-up value', align: 'right', money: true },
      ],
      rows: mapped,
      totals: {
        item: 'Total',
        sku: '',
        location: '',
        available: mapped.reduce((s, r) => s + r.available, 0),
        value: mapped.reduce((s, r) => s + r.value, 0),
      },
      period: q.from && q.to ? { from: q.from, to: q.to } : null,
      emptyMessage: 'Everything in stock has moved in this period.',
    };
  }

  /**
   * Why stock on hand changed over the period, per item per location:
   * opening stock, a column per cause (see MOVEMENT_BUCKETS), and
   * closing stock. Each row adds up, so it can be checked line by line.
   *
   * Closing is today's stock walked back through every movement since
   * the period ended; opening is closing less the period's movements.
   * Negative stock is shown as it is, since it means something was sold
   * that wasn't there.
   */
  async stockMovementSummaryData(q: ReportQuery): Promise<ReportData> {
    const from = q.from ? new Date(q.from) : null;
    const to = q.to ? new Date(q.to) : null;
    const walkIn = sql.join(
      WALK_IN_CHANNELS.map((c) => sql`${c}`),
      sql`, `,
    );

    // Every movement since the start of the period, summed by what it
    // was. Those after the period only walk today's stock back to the
    // closing figure.
    const moved = await this.drizzle.execute<{
      variant_id: string;
      location_id: string;
      type: string;
      up: boolean;
      walk_in: boolean;
      after: boolean;
      delta: string;
    }>(sql`
      SELECT im.product_variant_id AS variant_id,
             im.location_id,
             im.type,
             im.delta_available > 0 AS up,
             coalesce(o.channel IN (${walkIn}), false) AS walk_in,
             ${to ? sql`im.created_at > ${to.toISOString()}::timestamptz` : sql`false`} AS after,
             sum(im.delta_available) AS delta
      FROM inventory_movements im
      LEFT JOIN orders o
             ON o.id = im.ref_id
            AND im.ref_type IN ('order', 'pos')
      WHERE im.company_id = ${q.companyId}
        AND im.delta_available <> 0
        ${from ? sql`AND im.created_at >= ${from.toISOString()}::timestamptz` : sql``}
        ${q.storeId ? sql`AND im.store_id = ${q.storeId}` : sql``}
        ${q.locationId ? sql`AND im.location_id = ${q.locationId}` : sql``}
      GROUP BY 1, 2, 3, 4, 5, 6
    `);

    type Sums = Record<MovementBucket, number> & { after: number };
    const empty = (): Sums => ({
      after: 0,
      ...(Object.fromEntries(MOVEMENT_BUCKETS.map((b) => [b.key, 0])) as Record<
        MovementBucket,
        number
      >),
    });
    const sums = new Map<string, Sums>();
    for (const m of moved.rows) {
      const key = `${m.variant_id}|${m.location_id}`;
      const row = sums.get(key) ?? empty();
      const delta = Number(m.delta ?? 0);
      if (m.after) row.after += delta;
      else row[movementBucket(m.type, m.up ? 1 : -1, m.walk_in)] += delta;
      sums.set(key, row);
    }

    const clauses = [eq(inventoryItems.companyId, q.companyId)];
    if (q.storeId) clauses.push(eq(inventoryItems.storeId, q.storeId));
    if (q.locationId) clauses.push(eq(inventoryItems.locationId, q.locationId));

    const stock = await this.drizzle
      .select({
        variantId: inventoryItems.productVariantId,
        locationId: inventoryItems.locationId,
        item: ITEM_LABEL,
        sku: productVariants.sku,
        location: inventoryLocations.name,
        current: inventoryItems.available,
      })
      .from(inventoryItems)
      .leftJoin(
        productVariants,
        eq(inventoryItems.productVariantId, productVariants.id),
      )
      .leftJoin(products, eq(productVariants.productId, products.id))
      .leftJoin(
        inventoryLocations,
        eq(inventoryItems.locationId, inventoryLocations.id),
      )
      .where(and(...clauses))
      .orderBy(ITEM_LABEL, inventoryLocations.name);

    const rows = stock
      .map((r) => {
        const moves = sums.get(`${r.variantId}|${r.locationId}`) ?? empty();
        const closing = Number(r.current ?? 0) - moves.after;
        const net = MOVEMENT_BUCKETS.reduce((t, b) => t + moves[b.key], 0);
        return {
          item: r.item ?? '—',
          sku: r.sku ?? '—',
          location: r.location ?? '—',
          opening: closing - net,
          ...Object.fromEntries(
            MOVEMENT_BUCKETS.map((b) => [b.key, moves[b.key]]),
          ),
          closing,
        } as Record<string, string | number> & {
          opening: number;
          closing: number;
        };
      })
      // Lines with stock either side of the period, or that moved in it.
      .filter(
        (r) =>
          r.opening !== 0 ||
          r.closing !== 0 ||
          MOVEMENT_BUCKETS.some((b) => r[b.key] !== 0),
      );

    const total = (field: string) =>
      rows.reduce((t, r) => t + Number(r[field] ?? 0), 0);
    // Other is for movement types added later: shown only once one is.
    const buckets = MOVEMENT_BUCKETS.filter(
      (b) => b.key !== 'other' || total('other') !== 0,
    );

    return {
      columns: [
        { field: 'item', title: 'Item' },
        { field: 'sku', title: 'SKU' },
        { field: 'location', title: 'Location' },
        { field: 'opening', title: 'Opening', align: 'right' },
        ...buckets.map((b) => ({
          field: b.key,
          title: b.title,
          align: 'right' as const,
        })),
        { field: 'closing', title: 'Closing', align: 'right' },
      ],
      rows,
      totals: rows.length
        ? {
            item: 'Total',
            sku: '',
            location: '',
            opening: total('opening'),
            ...Object.fromEntries(buckets.map((b) => [b.key, total(b.key)])),
            closing: total('closing'),
          }
        : null,
      period: q.from && q.to ? { from: q.from, to: q.to } : null,
      emptyMessage: 'Nothing was in stock or moved in this period.',
      note: rows.length
        ? 'Each line adds up: opening plus the changes gives closing. Sales, transfers out and stock removed are minus figures.' +
          (q.locationId
            ? ''
            : ' Across all locations, transfers out less transfers in is stock in transit, or written off on the way.')
        : undefined,
    };
  }

  /**
   * Stock on the road between locations, one row per transfer line still
   * open (see loadInTransitLines), longest on the road first. It has left
   * the sending location and isn't in the receiving one's stock yet.
   */
  async stockInTransitData(q: ReportQuery): Promise<ReportData> {
    const lines = await loadInTransitLines(this.drizzle, q);
    const now = new Date();
    const zone = safeZone(q.timezone);
    const date = (d: Date | null) =>
      d ? d.toLocaleDateString('en-CA', { timeZone: zone }) : '';

    let missingCost = 0;
    const rows = lines.map((l) => {
      if (l.unitCost == null) missingCost += 1;
      return {
        transferId: l.transferId,
        dispatched: date(l.dispatchedAt),
        reference: l.reference,
        fromLocation: l.fromLocation,
        toLocation: l.toLocation,
        item: l.item,
        sku: l.sku || '—',
        sent: l.sent,
        received: l.received,
        damaged: l.damaged,
        outstanding: l.outstanding,
        days: daysBetween(l.dispatchedAt, now),
        value: l.outstanding * l.unitPrice,
        costValue: l.unitCost == null ? null : l.outstanding * l.unitCost,
      };
    });
    const transfers = new Set(rows.map((r) => r.transferId)).size;
    const sum = (f: 'outstanding' | 'value' | 'costValue') =>
      rows.reduce((t, r) => t + Number(r[f] ?? 0), 0);

    return {
      columns: [
        { field: 'dispatched', title: 'Dispatched' },
        {
          field: 'reference',
          title: 'Transfer',
          linkTo: { hrefBase: '/inventory/transfers', idField: 'transferId' },
        },
        { field: 'fromLocation', title: 'From' },
        { field: 'toLocation', title: 'To' },
        { field: 'item', title: 'Item' },
        { field: 'sku', title: 'SKU' },
        { field: 'sent', title: 'Sent', align: 'right' },
        { field: 'received', title: 'Received', align: 'right' },
        { field: 'damaged', title: 'Damaged', align: 'right' },
        { field: 'outstanding', title: 'Outstanding', align: 'right' },
        { field: 'days', title: 'Days on the road', align: 'right' },
        { field: 'value', title: 'Retail value', align: 'right', money: true },
        {
          field: 'costValue',
          title: 'Cost value',
          align: 'right',
          money: true,
        },
      ],
      rows,
      totals: rows.length
        ? {
            dispatched: 'Total',
            reference: `${transfers} ${transfers === 1 ? 'transfer' : 'transfers'}`,
            fromLocation: '',
            toLocation: '',
            item: '',
            sku: '',
            sent: '',
            received: '',
            damaged: '',
            outstanding: sum('outstanding'),
            days: '',
            value: sum('value'),
            costValue: sum('costValue'),
          }
        : null,
      period: null,
      asOf: new Date().toISOString().slice(0, 10),
      emptyMessage: 'Nothing is in transit.',
      note: rows.length
        ? "Outstanding is what was sent and hasn't been received, written off or returned, damaged units waiting for a decision included. It has left the sending location and isn't in anyone's stock on hand." +
          (missingCost
            ? ` ${missingCost} line${missingCost === 1 ? ' has' : 's have'} no cost price, so ${missingCost === 1 ? "it isn't" : "they aren't"} in the cost value.`
            : '')
        : undefined,
    };
  }

  /**
   * Transfers between locations, one row per line: what was asked for,
   * sent, received, damaged and settled, how long it took and who sent
   * and received it. A transfer saved with no items still gets a row, so
   * it isn't hidden. Dated by when the transfer was created.
   */
  async transferSummaryData(q: ReportQuery): Promise<ReportData> {
    // The day in the report's zone. Transfer times are stored without a
    // zone, in UTC, so they're read as UTC first.
    const localDate = (column: string) =>
      sql.raw(
        `date((${column} at time zone 'UTC') at time zone '${safeZone(q.timezone)}')`,
      );

    const result = await this.drizzle.execute<{
      transfer_id: string;
      created: string;
      reference: string;
      from_location: string | null;
      to_location: string | null;
      status: string;
      item: string | null;
      sku: string | null;
      requested: number | null;
      sent: number | null;
      received: number | null;
      damaged: number | null;
      written_off: number | null;
      returned: number | null;
      days: number | null;
      sent_by: string | null;
      received_by: string | null;
    }>(sql`
      SELECT t.id AS transfer_id,
             ${localDate('t.created_at')} AS created,
             coalesce(nullif(t.reference, ''), upper(left(t.id::text, 8))) AS reference,
             fl.name AS from_location,
             tl.name AS to_location,
             t.status,
             concat_ws(' — ', p.name, nullif(pv.title, '')) AS item,
             pv.sku,
             ti.quantity AS requested,
             ti.quantity_dispatched AS sent,
             ti.quantity_received AS received,
             ti.quantity_damaged AS damaged,
             ti.quantity_written_off AS written_off,
             ti.quantity_returned AS returned,
             -- From dispatch to the receipt that settled it, or to now
             -- while it's open. None for a draft, or a transfer recalled.
             CASE
               WHEN t.dispatched_at IS NULL OR t.status = 'cancelled' THEN NULL
               ELSE floor(extract(epoch FROM (coalesce(t.completed_at, now() at time zone 'UTC') - t.dispatched_at)) / 86400)::int
             END AS days,
             nullif(trim(concat_ws(' ', sender.first_name, sender.last_name)), '') AS sent_by,
             nullif(trim(concat_ws(' ', receiver.first_name, receiver.last_name)), '') AS received_by
      FROM inventory_transfers t
      LEFT JOIN inventory_locations fl ON fl.id = t.from_location_id
      LEFT JOIN inventory_locations tl ON tl.id = t.to_location_id
      LEFT JOIN inventory_transfer_items ti ON ti.transfer_id = t.id
      LEFT JOIN product_variants pv ON pv.id = ti.product_variant_id
      LEFT JOIN products p ON p.id = pv.product_id
      LEFT JOIN users sender ON sender.id = t.dispatched_by
      LEFT JOIN users receiver ON receiver.id = t.received_by
      WHERE t.company_id = ${q.companyId}
        ${q.from ? sql`AND t.created_at >= (${new Date(q.from).toISOString()}::timestamptz at time zone 'UTC')` : sql``}
        ${q.to ? sql`AND t.created_at <= (${new Date(q.to).toISOString()}::timestamptz at time zone 'UTC')` : sql``}
        ${q.storeId ? sql`AND (fl.store_id = ${q.storeId} OR tl.store_id = ${q.storeId})` : sql``}
        ${q.locationId ? sql`AND (t.from_location_id = ${q.locationId} OR t.to_location_id = ${q.locationId})` : sql``}
      ORDER BY t.created_at DESC, t.id, p.name, pv.title
    `);

    const n = (v: number | null) => Number(v ?? 0);
    const rows = result.rows.map((r) => {
      const sent = n(r.sent);
      const outstanding =
        r.status === 'cancelled'
          ? 0
          : sent - n(r.received) - n(r.written_off) - n(r.returned);
      return {
        transferId: r.transfer_id,
        created: String(r.created ?? ''),
        reference: r.reference,
        fromLocation: (r.from_location ?? '').trim() || '—',
        toLocation: (r.to_location ?? '').trim() || '—',
        status: transferStatusLabel(r.status),
        item: r.item || '—',
        sku: r.sku ?? '',
        requested: n(r.requested),
        sent,
        received: n(r.received),
        damaged: n(r.damaged),
        writtenOff: n(r.written_off),
        returned: n(r.returned),
        outstanding: Math.max(0, outstanding),
        days: r.days == null ? '' : Number(r.days),
        sentBy: r.sent_by ?? '',
        receivedBy: r.received_by ?? '',
      };
    });
    const transfers = new Set(rows.map((r) => r.transferId)).size;
    const sum = (f: keyof (typeof rows)[number]) =>
      rows.reduce((t, r) => t + Number(r[f] || 0), 0);
    const qty = [
      ['requested', 'Requested'],
      ['sent', 'Sent'],
      ['received', 'Received'],
      ['damaged', 'Damaged'],
      ['writtenOff', 'Written off'],
      ['returned', 'Returned'],
      ['outstanding', 'Outstanding'],
    ] as const;

    return {
      columns: [
        { field: 'created', title: 'Date' },
        {
          field: 'reference',
          title: 'Transfer',
          linkTo: { hrefBase: '/inventory/transfers', idField: 'transferId' },
        },
        { field: 'fromLocation', title: 'From' },
        { field: 'toLocation', title: 'To' },
        { field: 'status', title: 'Status' },
        { field: 'item', title: 'Item' },
        { field: 'sku', title: 'SKU' },
        ...qty.map(([field, title]) => ({
          field,
          title,
          align: 'right' as const,
        })),
        { field: 'days', title: 'Days in transit', align: 'right' },
        { field: 'sentBy', title: 'Sent by' },
        { field: 'receivedBy', title: 'Received by' },
      ],
      rows,
      totals: rows.length
        ? {
            created: 'Total',
            reference: `${transfers} ${transfers === 1 ? 'transfer' : 'transfers'}`,
            fromLocation: '',
            toLocation: '',
            status: '',
            item: '',
            sku: '',
            ...Object.fromEntries(qty.map(([field]) => [field, sum(field)])),
            days: '',
            sentBy: '',
            receivedBy: '',
          }
        : null,
      period: q.from && q.to ? { from: q.from, to: q.to } : null,
      emptyMessage: 'No transfers were created in this period.',
      note: rows.length
        ? "Outstanding is sent but not yet received, written off or returned. Days in transit run from dispatch to the receipt that settled it, or to today while it's open."
        : undefined,
    };
  }

  /**
   * Orders dispatched in the period, one row per item sent: which order,
   * to whom, where to, and what went in it. Custom lines such as a
   * delivery fee are not goods and are left out.
   */
  async dispatchSummaryData(q: ReportQuery): Promise<ReportData> {
    const clauses = [eq(orderDispatches.companyId, q.companyId)];
    if (q.from) clauses.push(gte(orderDispatches.createdAt, new Date(q.from)));
    if (q.to) clauses.push(lte(orderDispatches.createdAt, new Date(q.to)));
    if (q.storeId) clauses.push(eq(orderDispatches.storeId, q.storeId));

    const rows = await this.drizzle
      .select({
        dispatchId: orderDispatches.id,
        requested: this.day(orderDispatches.createdAt, q),
        dispatched: this.day(orderDispatches.dispatchedAt, q),
        status: orderDispatches.status,
        orderNumber: orders.orderNumber,
        // The name the parcel is addressed to, else the customer record.
        customer: sql<string>`coalesce(nullif(trim(concat_ws(' ', ${orders.shippingAddress} ->> 'firstName', ${orders.shippingAddress} ->> 'lastName')), ''), nullif(trim(${customers.displayName}), ''))`,
        delivery: orders.deliveryMethodType,
        city: sql<string | null>`${orders.shippingAddress} ->> 'city'`,
        state: sql<string | null>`${orders.shippingAddress} ->> 'state'`,
        item: orderItems.name,
        sku: orderItems.sku,
        qty: orderItems.quantity,
      })
      .from(orderDispatches)
      .leftJoin(orders, eq(orders.id, orderDispatches.orderId))
      .leftJoin(customers, eq(customers.id, orders.customerId))
      .leftJoin(orderItems, eq(orderItems.orderId, orderDispatches.orderId))
      .where(and(...clauses))
      .orderBy(
        desc(orderDispatches.createdAt),
        orderDispatches.id,
        orderItems.name,
      );

    const mapped = rows.map((r) => ({
      // When it went out; a dispatch still waiting shows when it was asked for.
      date: String(r.dispatched ?? r.requested ?? ''),
      order: r.orderNumber ?? '—',
      customer: r.customer || '—',
      destination: dispatchDestination(r.delivery, r.city, r.state),
      item: r.item || '—',
      sku: r.sku ?? '',
      qty: Number(r.qty ?? 0),
      status: humanLabel(r.status),
    }));
    const dispatches = new Set(rows.map((r) => r.dispatchId)).size;

    return {
      columns: [
        { field: 'date', title: 'Date' },
        { field: 'order', title: 'Order' },
        { field: 'customer', title: 'Customer' },
        { field: 'destination', title: 'Destination' },
        { field: 'item', title: 'Item' },
        { field: 'sku', title: 'SKU' },
        { field: 'qty', title: 'Qty', align: 'right' },
        { field: 'status', title: 'Status' },
      ],
      rows: mapped,
      totals: mapped.length
        ? {
            date: 'Total',
            order: `${dispatches} ${dispatches === 1 ? 'dispatch' : 'dispatches'}`,
            customer: '',
            destination: '',
            item: '',
            sku: '',
            qty: mapped.reduce((sum, r) => sum + r.qty, 0),
            status: '',
          }
        : null,
      period: q.from && q.to ? { from: q.from, to: q.to } : null,
      emptyMessage: 'Nothing was dispatched in this period.',
    };
  }

  /**
   * Stock lost, by reason: removed by hand (damaged, lost or stolen, own
   * use, a count that came up short) and written off on a transfer. One
   * row per reason, item and location, valued at today's prices since a
   * movement doesn't keep what the stock cost then.
   *
   * Stock set to a lower figure, as a stock count does, is a count
   * correction. Removals from before reasons were asked for, or from an
   * app that doesn't ask, have none.
   */
  async stockLossesData(q: ReportQuery): Promise<ReportData> {
    const from = q.from ? new Date(q.from).toISOString() : null;
    const to = q.to ? new Date(q.to).toISOString() : null;

    const removed = await this.drizzle.execute<LossRow>(sql`
      SELECT CASE
               WHEN im.meta ->> 'reason' = 'stock_level_set' THEN 'count_correction'
               ELSE coalesce(im.meta ->> 'reason', '')
             END AS reason,
             concat_ws(' — ', p.name, nullif(pv.title, '')) AS item,
             pv.sku,
             l.name AS location,
             pv.regular_price AS unit_price,
             pv.cost_price AS unit_cost,
             -sum(im.delta_available) AS qty
      FROM inventory_movements im
      LEFT JOIN product_variants pv ON pv.id = im.product_variant_id
      LEFT JOIN products p ON p.id = pv.product_id
      LEFT JOIN inventory_locations l ON l.id = im.location_id
      WHERE im.company_id = ${q.companyId}
        AND im.type = 'adjustment'
        AND im.delta_available < 0
        ${from ? sql`AND im.created_at >= ${from}::timestamptz` : sql``}
        ${to ? sql`AND im.created_at <= ${to}::timestamptz` : sql``}
        ${q.storeId ? sql`AND im.store_id = ${q.storeId}` : sql``}
        ${q.locationId ? sql`AND im.location_id = ${q.locationId}` : sql``}
      GROUP BY 1, 2, 3, 4, 5, 6
    `);

    // Written off on a transfer: lost on the way. Dated when the transfer
    // was settled, which closes it; transfer times are stored without a
    // zone, in UTC.
    const writtenOff = await this.drizzle.execute<LossRow>(sql`
      SELECT 'written_off' AS reason,
             concat_ws(' — ', p.name, nullif(pv.title, '')) AS item,
             pv.sku,
             concat(coalesce(fl.name, '—'), ' → ', coalesce(tl.name, '—')) AS location,
             pv.regular_price AS unit_price,
             pv.cost_price AS unit_cost,
             sum(ti.quantity_written_off) AS qty
      FROM inventory_transfer_items ti
      JOIN inventory_transfers t ON t.id = ti.transfer_id
      LEFT JOIN inventory_locations fl ON fl.id = t.from_location_id
      LEFT JOIN inventory_locations tl ON tl.id = t.to_location_id
      LEFT JOIN product_variants pv ON pv.id = ti.product_variant_id
      LEFT JOIN products p ON p.id = pv.product_id
      WHERE t.company_id = ${q.companyId}
        AND ti.quantity_written_off > 0
        ${from ? sql`AND coalesce(t.completed_at, t.updated_at) >= (${from}::timestamptz at time zone 'UTC')` : sql``}
        ${to ? sql`AND coalesce(t.completed_at, t.updated_at) <= (${to}::timestamptz at time zone 'UTC')` : sql``}
        ${q.storeId ? sql`AND (fl.store_id = ${q.storeId} OR tl.store_id = ${q.storeId})` : sql``}
        ${q.locationId ? sql`AND (t.from_location_id = ${q.locationId} OR t.to_location_id = ${q.locationId})` : sql``}
      GROUP BY 1, 2, 3, 4, 5, 6
    `);

    let missingCost = 0;
    const rows = [...removed.rows, ...writtenOff.rows]
      .map((r) => {
        const qty = Number(r.qty ?? 0);
        const cost = r.unit_cost == null ? null : Number(r.unit_cost);
        if (cost == null && qty > 0) missingCost += 1;
        return {
          rank: lossReasonOrder(r.reason),
          row: {
            reason: lossReasonLabel(r.reason),
            item: (r.item ?? '').trim() || '—',
            sku: r.sku ?? '',
            location: (r.location ?? '').trim() || '—',
            qty,
            costValue: cost == null ? null : qty * cost,
            value: qty * Number(r.unit_price ?? 0),
          },
        };
      })
      .filter(({ row }) => row.qty > 0)
      // By reason, then the costliest first.
      .sort(
        (a, b) =>
          a.rank - b.rank ||
          (b.row.costValue ?? -1) - (a.row.costValue ?? -1) ||
          a.row.item.localeCompare(b.row.item),
      )
      .map(({ row }) => row);

    const reasons = new Set(rows.map((r) => r.reason));
    const sum = (f: 'qty' | 'costValue' | 'value') =>
      rows.reduce((t, r) => t + Number(r[f] ?? 0), 0);

    return {
      columns: [
        { field: 'reason', title: 'Reason' },
        { field: 'item', title: 'Item' },
        { field: 'sku', title: 'SKU' },
        { field: 'location', title: 'Location' },
        { field: 'qty', title: 'Qty', align: 'right' },
        {
          field: 'costValue',
          title: 'Cost value',
          align: 'right',
          money: true,
        },
        { field: 'value', title: 'Retail value', align: 'right', money: true },
      ],
      rows,
      totals: rows.length
        ? {
            reason: 'Total',
            item: '',
            sku: '',
            location: '',
            qty: sum('qty'),
            costValue: sum('costValue'),
            value: sum('value'),
          }
        : null,
      period: q.from && q.to ? { from: q.from, to: q.to } : null,
      emptyMessage: 'No stock was removed or written off in this period.',
      note: rows.length
        ? [
            "Valued at today's cost and selling prices.",
            reasons.has(lossReasonLabel('count_correction'))
              ? 'Count corrections include stock set to a lower figure, as a stock count does; stock found and added back isn’t taken off.'
              : '',
            reasons.has(lossReasonLabel('written_off'))
              ? 'Transfer write-offs are dated when the transfer was settled, and show the route.'
              : '',
            reasons.has(lossReasonLabel(''))
              ? `"${lossReasonLabel('')}" is stock removed before a reason was asked for, or from the app.`
              : '',
            missingCost
              ? `${missingCost} line${missingCost === 1 ? ' has' : 's have'} no cost price, so ${missingCost === 1 ? "it isn't" : "they aren't"} in the cost value.`
              : '',
          ]
            .filter(Boolean)
            .join(' ')
        : undefined,
    };
  }

  /**
   * Till sales that went through with no stock to sell: made offline, and
   * synced after the stock had run out, so the till couldn't stop them
   * (pos_deduct_forced). Every item in such a sale is moved that way, so
   * only those that were short are shown, with what the location holds
   * now: below zero still needs a count or a restock.
   */
  async oversoldStockData(q: ReportQuery): Promise<ReportData> {
    const zone = safeZone(q.timezone);
    const sold = sql`coalesce((im.meta ->> 'requestedQty')::numeric, -im.delta_available)`;
    const before = sql`(im.meta ->> 'availableBefore')::numeric`;

    const result = await this.drizzle.execute<{
      day: string;
      order_id: string | null;
      order_number: string | null;
      item: string | null;
      sku: string | null;
      location: string | null;
      sold: string | number;
      before: string | number | null;
      now: number | null;
    }>(sql`
      SELECT ${sql.raw(`date(im.created_at at time zone '${zone}')`)} AS day,
             o.id AS order_id,
             o.order_number,
             concat_ws(' — ', p.name, nullif(pv.title, '')) AS item,
             pv.sku,
             l.name AS location,
             ${sold} AS sold,
             ${before} AS before,
             ii.available AS now
      FROM inventory_movements im
      LEFT JOIN orders o
             ON o.id = im.ref_id
            AND im.ref_type = 'order'
      LEFT JOIN product_variants pv ON pv.id = im.product_variant_id
      LEFT JOIN products p ON p.id = pv.product_id
      LEFT JOIN inventory_locations l ON l.id = im.location_id
      LEFT JOIN inventory_items ii
             ON ii.company_id = im.company_id
            AND ii.product_variant_id = im.product_variant_id
            AND ii.location_id = im.location_id
      WHERE im.company_id = ${q.companyId}
        AND im.type = 'pos_deduct_forced'
        AND (${before} IS NULL OR ${before} < ${sold})
        ${q.from ? sql`AND im.created_at >= ${new Date(q.from).toISOString()}::timestamptz` : sql``}
        ${q.to ? sql`AND im.created_at <= ${new Date(q.to).toISOString()}::timestamptz` : sql``}
        ${q.storeId ? sql`AND im.store_id = ${q.storeId}` : sql``}
        ${q.locationId ? sql`AND im.location_id = ${q.locationId}` : sql``}
      ORDER BY im.created_at DESC, p.name, pv.title
    `);

    const rows = result.rows.map((r) => {
      const qty = Number(r.sold ?? 0);
      const then = r.before == null ? null : Number(r.before);
      return {
        orderId: r.order_id ?? '',
        date: String(r.day ?? ''),
        order: r.order_number ?? '—',
        item: (r.item ?? '').trim() || '—',
        sku: r.sku ?? '',
        location: (r.location ?? '').trim() || '—',
        sold: qty,
        before: then ?? '',
        // What the sale took that wasn't there: all of it once the
        // location was already at or below zero.
        short: then == null ? '' : Math.min(qty, qty - then),
        now: r.now == null ? '' : Number(r.now),
      };
    });
    const orders = new Set(rows.map((r) => r.orderId || r.order)).size;
    const sum = (f: 'sold' | 'short') =>
      rows.reduce((t, r) => t + Number(r[f] || 0), 0);

    return {
      columns: [
        { field: 'date', title: 'Date' },
        {
          field: 'order',
          title: 'Order',
          linkTo: { hrefBase: '/sales/orders', idField: 'orderId' },
        },
        { field: 'item', title: 'Item' },
        { field: 'sku', title: 'SKU' },
        { field: 'location', title: 'Location' },
        { field: 'sold', title: 'Sold', align: 'right' },
        { field: 'before', title: 'In stock then', align: 'right' },
        { field: 'short', title: 'Short by', align: 'right' },
        { field: 'now', title: 'In stock now', align: 'right' },
      ],
      rows,
      totals: rows.length
        ? {
            date: 'Total',
            order: `${orders} ${orders === 1 ? 'sale' : 'sales'}`,
            item: '',
            sku: '',
            location: '',
            sold: sum('sold'),
            before: '',
            short: sum('short'),
            now: '',
          }
        : null,
      period: q.from && q.to ? { from: q.from, to: q.to } : null,
      emptyMessage: 'No sale went through without the stock in this period.',
      note: rows.length
        ? "These till sales were made offline and synced after the stock had run out, so the till couldn't stop them. In stock now below zero means the location still needs a count or a restock."
        : undefined,
    };
  }
}
