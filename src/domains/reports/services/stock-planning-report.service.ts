import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import {
  daysOfCover,
  loadStockCover,
  planRebalance,
  shortOf,
  spareOf,
  windowDays,
  type CoverLine,
} from 'src/domains/commerce/inventory/stock-planning';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import type { ReportData, ReportQuery } from '../report-data.types';
import { safeZone } from '../report-zone';

const DAY = 86_400_000;

/** The report's window, the last 30 days when none is given. */
function windowOf(q: ReportQuery) {
  const to = q.to ? new Date(q.to) : new Date();
  const from = q.from ? new Date(q.from) : new Date(to.getTime() - 30 * DAY);
  return { from, to, days: windowDays(from, to) };
}

/** A rate per day: two decimals below 1, so a slow seller isn't 0. */
const perDayOf = (n: number) =>
  n < 1 ? Math.round(n * 100) / 100 : Math.round(n * 10) / 10;

/**
 * Stock planning (stock-planning.ts) and stock counts: how long stock
 * lasts and what to buy, what to move between locations, and how counts
 * compared with what the system had.
 */
@Injectable()
export class StockPlanningReportService {
  constructor(@Inject(DRIZZLE) private readonly drizzle: db) {}

  /**
   * Per item and location that sold in the window: how many days its
   * stock lasts at that rate, what it needs to last as long again, how
   * much of that other locations can send, and what's left to buy.
   */
  async stockCoverData(q: ReportQuery): Promise<ReportData> {
    const { from, to, days } = windowOf(q);
    const lines = await loadStockCover(this.drizzle, {
      companyId: q.companyId,
      storeId: q.storeId,
      from,
      to,
    });
    // Planned across every location, then narrowed: a location's moves
    // depend on the others' spare.
    const { moves, toBuy } = planRebalance(lines);
    const movingIn = new Map<string, number>();
    for (const m of moves) {
      const key = `${m.variantId}|${m.toLocationId}`;
      movingIn.set(key, (movingIn.get(key) ?? 0) + m.qty);
    }

    let missingCost = 0;
    const rows = lines
      .filter((l) => l.sold > 0)
      .filter((l) => !q.locationId || l.locationId === q.locationId)
      .map((l) => {
        const key = `${l.variantId}|${l.locationId}`;
        const cover = daysOfCover(l, days);
        const buy = toBuy.get(key) ?? 0;
        if (buy > 0 && l.unitCost == null) missingCost += 1;
        return {
          item: l.item,
          sku: l.sku || '—',
          location: l.location,
          sellable: l.sellable,
          incoming: l.incoming,
          sold: l.sold,
          perDay: perDayOf(l.sold / days),
          cover: cover == null ? null : Math.floor(cover),
          short: shortOf(l),
          moveIn: movingIn.get(key) ?? 0,
          toBuy: buy,
          costToBuy: l.unitCost == null ? null : buy * l.unitCost,
        };
      })
      .sort(
        (a, b) =>
          (a.cover ?? Infinity) - (b.cover ?? Infinity) ||
          b.sold - a.sold ||
          a.item.localeCompare(b.item),
      );

    const sum = (f: 'sold' | 'short' | 'moveIn' | 'toBuy' | 'costToBuy') =>
      rows.reduce((t, r) => t + Number(r[f] ?? 0), 0);

    return {
      columns: [
        { field: 'item', title: 'Item' },
        { field: 'sku', title: 'SKU' },
        { field: 'location', title: 'Location' },
        { field: 'sellable', title: 'Sellable', align: 'right' },
        { field: 'incoming', title: 'On its way', align: 'right' },
        { field: 'sold', title: 'Sold', align: 'right' },
        { field: 'perDay', title: 'Per day', align: 'right' },
        { field: 'cover', title: 'Days of cover', align: 'right' },
        { field: 'short', title: 'Short by', align: 'right' },
        { field: 'moveIn', title: 'Move in', align: 'right' },
        { field: 'toBuy', title: 'To buy', align: 'right' },
        {
          field: 'costToBuy',
          title: 'Cost to buy',
          align: 'right',
          money: true,
        },
      ],
      rows,
      totals: rows.length
        ? {
            item: 'Total',
            sku: '',
            location: '',
            sellable: '',
            incoming: '',
            sold: sum('sold'),
            perDay: '',
            cover: '',
            short: sum('short'),
            moveIn: sum('moveIn'),
            toBuy: sum('toBuy'),
            costToBuy: sum('costToBuy'),
          }
        : null,
      period: q.from && q.to ? { from: q.from, to: q.to } : null,
      emptyMessage:
        'Nothing sold in this period, so there is no rate to plan from.',
      note: rows.length
        ? [
            `From what sold over these ${days} days. Days of cover is how long sellable stock and what's on its way last at that rate. Short by is what it needs to last ${days} days more. Move in is what other locations can spare for it (Rebalance Suggestions); To buy is the rest.`,
            "Items that didn't sell aren't listed: Dead Stock has those.",
            missingCost
              ? `${missingCost} line${missingCost === 1 ? ' has' : 's have'} no cost price, so ${missingCost === 1 ? "it isn't" : "they aren't"} in the cost to buy.`
              : '',
          ]
            .filter(Boolean)
            .join(' ')
        : undefined,
    };
  }

  /**
   * Stock to move before buying more: from locations with more than they
   * sold in the window to those short of lasting as long again. One row
   * per item on a route; the route links to a new transfer with the
   * route's items filled in.
   */
  async stockRebalanceData(q: ReportQuery): Promise<ReportData> {
    const { from, to, days } = windowOf(q);
    const lines = await loadStockCover(this.drizzle, {
      companyId: q.companyId,
      storeId: q.storeId,
      from,
      to,
    });
    const { moves } = planRebalance(lines);
    const lineOf = new Map<string, CoverLine>(
      lines.map((l) => [`${l.variantId}|${l.locationId}`, l]),
    );

    const transferHref = (fromId: string, toId: string) => {
      const params = new URLSearchParams({
        from: fromId,
        to: toId,
        suggested: '1',
        since: from.toISOString(),
        until: to.toISOString(),
      });
      if (q.storeId) params.set('storeId', q.storeId);
      return `/inventory/transfers/new?${params.toString()}`;
    };

    const rows = moves
      .filter(
        (m) =>
          !q.locationId ||
          m.fromLocationId === q.locationId ||
          m.toLocationId === q.locationId,
      )
      .map((m) => {
        const origin = lineOf.get(`${m.variantId}|${m.fromLocationId}`)!;
        const dest = lineOf.get(`${m.variantId}|${m.toLocationId}`)!;
        const cover = daysOfCover(dest, days);
        return {
          route: `${origin.location} → ${dest.location}`,
          transferHref: transferHref(m.fromLocationId, m.toLocationId),
          item: dest.item,
          sku: dest.sku || '—',
          move: m.qty,
          spare: spareOf(origin),
          short: shortOf(dest),
          cover: cover == null ? null : Math.floor(cover),
          value: m.qty * dest.unitPrice,
        };
      })
      .sort(
        (a, b) =>
          a.route.localeCompare(b.route) ||
          b.move - a.move ||
          a.item.localeCompare(b.item),
      );
    const routes = new Set(rows.map((r) => r.route)).size;

    return {
      columns: [
        {
          field: 'route',
          title: 'Route',
          linkTo: {
            hrefBase: '/inventory/transfers/new',
            idField: 'route',
            hrefField: 'transferHref',
          },
        },
        { field: 'item', title: 'Item' },
        { field: 'sku', title: 'SKU' },
        { field: 'move', title: 'Move', align: 'right' },
        { field: 'spare', title: 'Spare at origin', align: 'right' },
        { field: 'short', title: 'Short here', align: 'right' },
        { field: 'cover', title: 'Days of cover here', align: 'right' },
        { field: 'value', title: 'Retail value', align: 'right', money: true },
      ],
      rows,
      totals: rows.length
        ? {
            route: `${routes} ${routes === 1 ? 'transfer' : 'transfers'}`,
            item: '',
            sku: '',
            move: rows.reduce((t, r) => t + r.move, 0),
            spare: '',
            short: '',
            cover: '',
            value: rows.reduce((t, r) => t + r.value, 0),
          }
        : null,
      period: q.from && q.to ? { from: q.from, to: q.to } : null,
      emptyMessage:
        'Nothing to move: no location is short that another can cover.',
      note: rows.length
        ? `From what sold over these ${days} days. A location is short when its stock won't last ${days} days more; spare is stock beyond what a location sold, so one that sold nothing (a warehouse) can give all of it. Open a route to start a transfer with its items filled in.`
        : undefined,
    };
  }

  /**
   * Applied stock counts, item by item: what the system had, what was
   * counted, and the difference at the cost price when it was applied.
   * Biggest differences first within each count.
   */
  async stockCountVarianceData(q: ReportQuery): Promise<ReportData> {
    const zone = safeZone(q.timezone);
    const result = await this.drizzle.execute<{
      count_id: string;
      reference: string;
      day: string;
      location: string | null;
      item: string | null;
      sku: string | null;
      expected: number | null;
      counted: number;
      unit_cost: string | null;
      counted_by: string | null;
    }>(sql`
      SELECT c.id AS count_id,
             c.reference,
             ${sql.raw(`date(c.completed_at at time zone '${zone}')`)} AS day,
             l.name AS location,
             concat_ws(' — ', p.name, nullif(pv.title, '')) AS item,
             pv.sku,
             cl.expected,
             cl.counted,
             cl.unit_cost,
             nullif(trim(concat_ws(' ', u.first_name, u.last_name)), '') AS counted_by
      FROM stock_count_lines cl
      JOIN stock_counts c ON c.id = cl.count_id
      LEFT JOIN inventory_locations l ON l.id = c.location_id
      LEFT JOIN product_variants pv ON pv.id = cl.product_variant_id
      LEFT JOIN products p ON p.id = pv.product_id
      LEFT JOIN users u ON u.id = cl.counted_by
      WHERE c.company_id = ${q.companyId}
        AND c.status = 'completed'
        ${q.from ? sql`AND c.completed_at >= ${new Date(q.from).toISOString()}::timestamptz` : sql``}
        ${q.to ? sql`AND c.completed_at <= ${new Date(q.to).toISOString()}::timestamptz` : sql``}
        ${q.storeId ? sql`AND c.store_id = ${q.storeId}` : sql``}
        ${q.locationId ? sql`AND c.location_id = ${q.locationId}` : sql``}
      ORDER BY c.completed_at DESC, c.id,
               abs(cl.counted - coalesce(cl.expected, cl.counted)) DESC,
               p.name, pv.title
    `);

    let missingCost = 0;
    const rows = result.rows.map((r) => {
      const expected = Number(r.expected ?? r.counted);
      const counted = Number(r.counted);
      const variance = counted - expected;
      const cost = r.unit_cost == null ? null : Number(r.unit_cost);
      if (variance !== 0 && cost == null) missingCost += 1;
      return {
        countId: r.count_id,
        date: String(r.day ?? ''),
        count: r.reference,
        location: (r.location ?? '').trim() || '—',
        item: (r.item ?? '').trim() || '—',
        sku: r.sku ?? '',
        expected,
        counted,
        variance,
        value: cost == null ? null : variance * cost,
        countedBy: r.counted_by ?? '',
      };
    });

    const matched = rows.filter((r) => r.variance === 0).length;
    const counts = new Set(rows.map((r) => r.countId)).size;
    const sum = (f: 'expected' | 'counted' | 'variance' | 'value') =>
      rows.reduce((t, r) => t + Number(r[f] ?? 0), 0);

    return {
      columns: [
        { field: 'date', title: 'Date' },
        {
          field: 'count',
          title: 'Count',
          linkTo: { hrefBase: '/inventory/counts', idField: 'countId' },
        },
        { field: 'location', title: 'Location' },
        { field: 'item', title: 'Item' },
        { field: 'sku', title: 'SKU' },
        { field: 'expected', title: 'System had', align: 'right' },
        { field: 'counted', title: 'Counted', align: 'right' },
        { field: 'variance', title: 'Difference', align: 'right' },
        {
          field: 'value',
          title: 'Difference at cost',
          align: 'right',
          money: true,
        },
        { field: 'countedBy', title: 'Counted by' },
      ],
      rows,
      totals: rows.length
        ? {
            date: 'Total',
            count: `${counts} ${counts === 1 ? 'count' : 'counts'}`,
            location: '',
            item: '',
            sku: '',
            expected: sum('expected'),
            counted: sum('counted'),
            variance: sum('variance'),
            value: sum('value'),
            countedBy: '',
          }
        : null,
      period: q.from && q.to ? { from: q.from, to: q.to } : null,
      emptyMessage: 'No stock counts were applied in this period.',
      note: rows.length
        ? [
            `${matched} of ${rows.length} item${rows.length === 1 ? '' : 's'} counted matched what the system had (${Math.round((matched / rows.length) * 100)}%). A minus difference is stock missing; the counted figure became the stock.`,
            missingCost
              ? `${missingCost} difference${missingCost === 1 ? ' has' : 's have'} no cost price, so ${missingCost === 1 ? "it isn't" : "they aren't"} valued.`
              : '',
          ]
            .filter(Boolean)
            .join(' ')
        : undefined,
    };
  }
}
