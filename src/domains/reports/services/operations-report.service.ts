import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gte, inArray, lte, not, sql } from 'drizzle-orm';
import { neverStockedHere } from 'src/domains/commerce/inventory/stock-rows';
import { alias } from 'drizzle-orm/pg-core';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import {
  customers,
  inventoryItems,
  inventoryLocations,
  inventoryMovements,
  inventoryTransferItems,
  inventoryTransfers,
  orderDispatches,
  orderItems,
  orders,
  invoices,
  products,
  productVariants,
} from 'src/infrastructure/drizzle/schema';
import type { ReportData, ReportQuery } from '../report-data.types';
import { dispatchDestination, humanLabel } from '../report-labels';
import {
  CHANGES_ON_HAND,
  MOVEMENT_REFERENCE,
  RESERVATIONS_LEFT_OUT,
} from '../movement-reference';

const toMajor = (minor: unknown): number => Number(minor ?? 0) / 100;

/**
 * The timezone, safe to inline into SQL.
 *
 * Inlined rather than bound as a parameter because Postgres matches
 * GROUP BY against SELECT by expression text, and a bound value produces
 * a different placeholder in each. Inlining means validating — anything
 * that is not an IANA-shaped zone falls back to UTC.
 */
function safeZone(zone: string | undefined): string {
  if (!zone || !/^[A-Za-z0-9/_+-]{1,64}$/.test(zone)) return 'UTC';
  return zone;
}

/** Variant label: the product name, plus the variant when it adds anything. */
const ITEM_LABEL = sql<string>`concat_ws(' — ', ${products.name}, nullif(${productVariants.title}, ''))`;

/** A record with no reference of its own, named by the start of its id. */
const shortId = (id: string) => id.slice(0, 8).toUpperCase();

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
    };
  }

  /** Items at or below their safety stock — the reorder list. */
  async lowStockData(q: ReportQuery): Promise<ReportData> {
    const clauses = [
      eq(inventoryItems.companyId, q.companyId),
      sql`${inventoryItems.available} <= ${inventoryItems.safetyStock}`,
      not(neverStockedHere),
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

    const mapped = rows.map((r) => {
      const qty = Number(r.available ?? 0);
      const price = Number(r.unitPrice ?? 0);
      const hasCost = r.unitCost != null;
      const cost = hasCost ? Number(r.unitCost) : null;

      if (!hasCost && qty > 0) missingCost += 1;

      return {
        item: r.item ?? '—',
        sku: r.sku ?? '—',
        location: r.location ?? '—',
        available: qty,
        unitPrice: price,
        value: qty * price,
        unitCost: cost,
        costValue: cost == null ? null : qty * cost,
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
      note: missingCost
        ? `${missingCost} item${missingCost === 1 ? '' : 's'} in stock have no cost price, so they are not counted in the cost value.`
        : undefined,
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

  /** Net stock change per item across the period. */
  async stockPeriodData(q: ReportQuery): Promise<ReportData> {
    const clauses = [eq(inventoryMovements.companyId, q.companyId)];
    if (q.from)
      clauses.push(gte(inventoryMovements.createdAt, new Date(q.from)));
    if (q.to) clauses.push(lte(inventoryMovements.createdAt, new Date(q.to)));
    if (q.storeId) clauses.push(eq(inventoryMovements.storeId, q.storeId));

    const rows = await this.drizzle
      .select({
        item: ITEM_LABEL,
        sku: productVariants.sku,
        moves: sql<string>`count(*)`,
        inQty: sql<string>`sum(case when ${inventoryMovements.deltaAvailable} > 0 then ${inventoryMovements.deltaAvailable} else 0 end)`,
        outQty: sql<string>`sum(case when ${inventoryMovements.deltaAvailable} < 0 then -${inventoryMovements.deltaAvailable} else 0 end)`,
        net: sql<string>`sum(${inventoryMovements.deltaAvailable})`,
      })
      .from(inventoryMovements)
      .leftJoin(
        productVariants,
        eq(inventoryMovements.productVariantId, productVariants.id),
      )
      .leftJoin(products, eq(productVariants.productId, products.id))
      .where(and(...clauses))
      .groupBy(ITEM_LABEL, productVariants.sku)
      .orderBy(ITEM_LABEL);

    const mapped = rows.map((r) => ({
      item: r.item ?? '—',
      sku: r.sku ?? '—',
      moves: Number(r.moves ?? 0),
      inQty: Number(r.inQty ?? 0),
      outQty: Number(r.outQty ?? 0),
      net: Number(r.net ?? 0),
    }));

    return {
      columns: [
        { field: 'item', title: 'Item' },
        { field: 'sku', title: 'SKU' },
        { field: 'moves', title: 'Movements', align: 'right' },
        { field: 'inQty', title: 'In', align: 'right' },
        { field: 'outQty', title: 'Out', align: 'right' },
        { field: 'net', title: 'Net change', align: 'right' },
      ],
      rows: mapped,
      totals: {
        item: 'Total',
        sku: '',
        moves: mapped.reduce((s, r) => s + r.moves, 0),
        inQty: mapped.reduce((s, r) => s + r.inQty, 0),
        outQty: mapped.reduce((s, r) => s + r.outQty, 0),
        net: mapped.reduce((s, r) => s + r.net, 0),
      },
      period: q.from && q.to ? { from: q.from, to: q.to } : null,
      emptyMessage: 'No stock moved in this period.',
    };
  }

  /**
   * Stock transfers between locations, one row per item moved, so the
   * report says what went where rather than only that a transfer happened.
   * A transfer saved with no items still gets a row, so it isn't hidden.
   */
  async transferSummaryData(q: ReportQuery): Promise<ReportData> {
    const clauses = [eq(inventoryTransfers.companyId, q.companyId)];
    if (q.from)
      clauses.push(gte(inventoryTransfers.createdAt, new Date(q.from)));
    if (q.to) clauses.push(lte(inventoryTransfers.createdAt, new Date(q.to)));

    const from = alias(inventoryLocations, 'from_location');
    const to = alias(inventoryLocations, 'to_location');

    const rows = await this.drizzle
      .select({
        transferId: inventoryTransfers.id,
        created: this.day(inventoryTransfers.createdAt, q),
        reference: inventoryTransfers.reference,
        fromLocation: from.name,
        toLocation: to.name,
        status: inventoryTransfers.status,
        item: ITEM_LABEL,
        sku: productVariants.sku,
        qty: inventoryTransferItems.quantity,
      })
      .from(inventoryTransfers)
      .leftJoin(from, eq(inventoryTransfers.fromLocationId, from.id))
      .leftJoin(to, eq(inventoryTransfers.toLocationId, to.id))
      .leftJoin(
        inventoryTransferItems,
        eq(inventoryTransferItems.transferId, inventoryTransfers.id),
      )
      .leftJoin(
        productVariants,
        eq(productVariants.id, inventoryTransferItems.productVariantId),
      )
      .leftJoin(products, eq(products.id, productVariants.productId))
      .where(and(...clauses))
      .orderBy(
        desc(inventoryTransfers.createdAt),
        inventoryTransfers.id,
        ITEM_LABEL,
      );

    const mapped = rows.map((r) => ({
      created: String(r.created ?? ''),
      reference: r.reference || shortId(r.transferId),
      fromLocation: r.fromLocation ?? '—',
      toLocation: r.toLocation ?? '—',
      item: r.item || '—',
      sku: r.sku ?? '',
      qty: Number(r.qty ?? 0),
      status: humanLabel(r.status),
    }));
    const transfers = new Set(rows.map((r) => r.transferId)).size;

    return {
      columns: [
        { field: 'created', title: 'Date' },
        { field: 'reference', title: 'Reference' },
        { field: 'fromLocation', title: 'From' },
        { field: 'toLocation', title: 'To' },
        { field: 'item', title: 'Item' },
        { field: 'sku', title: 'SKU' },
        { field: 'qty', title: 'Qty', align: 'right' },
        { field: 'status', title: 'Status' },
      ],
      rows: mapped,
      totals: mapped.length
        ? {
            created: 'Total',
            reference: `${transfers} ${transfers === 1 ? 'transfer' : 'transfers'}`,
            fromLocation: '',
            toLocation: '',
            item: '',
            sku: '',
            qty: mapped.reduce((sum, r) => sum + r.qty, 0),
            status: '',
          }
        : null,
      period: q.from && q.to ? { from: q.from, to: q.to } : null,
      emptyMessage: 'No transfers were created in this period.',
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
}
