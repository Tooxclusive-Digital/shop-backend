import { sql } from 'drizzle-orm';
import type { db } from 'src/infrastructure/drizzle/types/drizzle';

/**
 * Stock planning: how long each item's stock lasts at each location at
 * the rate it sold, and where to move stock before buying more.
 *
 * The rate is units sold (orders fulfilled and till sales) over a window,
 * and the target is to last as long again: picking the last 30 days asks
 * "what does each location need for the next 30". Returns aren't netted
 * off. Shared by Days of Cover, Rebalance Suggestions and the new
 * transfer page's prefill, so the three agree.
 */
export type CoverLine = {
  variantId: string;
  locationId: string;
  location: string;
  product: string;
  variant: string;
  item: string;
  sku: string;
  /** On hand, less what's held for orders. */
  sellable: number;
  /** On its way here on a transfer. */
  incoming: number;
  sold: number;
  unitPrice: number;
  unitCost: number | null;
};

/** Sales that take stock: fulfilled orders and till sales. */
const SALE_TYPES = ['fulfill', 'pos_deduct', 'pos_deduct_forced'];

export async function loadStockCover(
  drizzle: db,
  opts: { companyId: string; storeId?: string; from: Date; to: Date },
): Promise<CoverLine[]> {
  const saleTypes = sql.join(
    SALE_TYPES.map((t) => sql`${t}`),
    sql`, `,
  );
  const outstanding = sql`(ti.quantity_dispatched - ti.quantity_received - ti.quantity_written_off - ti.quantity_returned)`;

  const result = await drizzle.execute<{
    variant_id: string;
    location_id: string;
    location: string | null;
    product: string | null;
    variant: string | null;
    sku: string | null;
    sellable: number | string;
    incoming: number | string;
    sold: number | string;
    unit_price: string | null;
    unit_cost: string | null;
  }>(sql`
    WITH sold AS (
      SELECT im.product_variant_id, im.location_id, -sum(im.delta_available) AS sold
      FROM inventory_movements im
      WHERE im.company_id = ${opts.companyId}
        AND im.type IN (${saleTypes})
        AND im.created_at >= ${opts.from.toISOString()}::timestamptz
        AND im.created_at <= ${opts.to.toISOString()}::timestamptz
      GROUP BY 1, 2
    ),
    incoming AS (
      SELECT ti.product_variant_id, t.to_location_id AS location_id,
             sum(${outstanding}) AS incoming
      FROM inventory_transfer_items ti
      JOIN inventory_transfers t ON t.id = ti.transfer_id
      WHERE t.company_id = ${opts.companyId}
        AND t.stock_out = true
        AND t.status <> 'cancelled'
        AND ${outstanding} > 0
      GROUP BY 1, 2
    )
    SELECT ii.product_variant_id AS variant_id,
           ii.location_id,
           l.name AS location,
           p.name AS product,
           pv.title AS variant,
           pv.sku,
           ii.available - ii.reserved AS sellable,
           coalesce(inc.incoming, 0) AS incoming,
           coalesce(s.sold, 0) AS sold,
           pv.regular_price AS unit_price,
           pv.cost_price AS unit_cost
    FROM inventory_items ii
    JOIN inventory_locations l
      ON l.id = ii.location_id AND l.is_active = true AND l.deleted_at IS NULL
    JOIN product_variants pv
      ON pv.id = ii.product_variant_id AND pv.deleted_at IS NULL
    JOIN products p ON p.id = pv.product_id AND p.deleted_at IS NULL
    LEFT JOIN sold s
      ON s.product_variant_id = ii.product_variant_id AND s.location_id = ii.location_id
    LEFT JOIN incoming inc
      ON inc.product_variant_id = ii.product_variant_id AND inc.location_id = ii.location_id
    WHERE ii.company_id = ${opts.companyId}
      ${opts.storeId ? sql`AND ii.store_id = ${opts.storeId}` : sql``}
      AND (ii.available <> 0 OR ii.reserved <> 0 OR s.sold IS NOT NULL OR inc.incoming IS NOT NULL)
  `);

  return result.rows.map((r) => {
    const product = (r.product ?? '').trim() || '—';
    const variant = (r.variant ?? '').trim();
    return {
      variantId: r.variant_id,
      locationId: r.location_id,
      location: (r.location ?? '').trim() || '—',
      product,
      variant,
      item: variant ? `${product} — ${variant}` : product,
      sku: r.sku ?? '',
      sellable: Number(r.sellable ?? 0),
      incoming: Number(r.incoming ?? 0),
      sold: Number(r.sold ?? 0),
      unitPrice: Number(r.unit_price ?? 0),
      unitCost: r.unit_cost == null ? null : Number(r.unit_cost),
    };
  });
}

/** Whole days in a window, at least 1. */
export function windowDays(from: Date, to: Date): number {
  return Math.max(1, Math.round((to.getTime() - from.getTime()) / 86_400_000));
}

/**
 * What a location needs to last as long again: what it sold, less what
 * it has and what's on its way. 0 when it has enough.
 */
export function shortOf(l: CoverLine): number {
  return Math.max(0, l.sold - Math.max(0, l.sellable) - l.incoming);
}

/**
 * What a location can give without running short itself: sellable stock
 * beyond its own sales for another window. A location that sold nothing
 * (a warehouse) can give all of it.
 */
export function spareOf(l: CoverLine): number {
  return Math.max(0, l.sellable - l.sold);
}

/** Days the stock lasts at the rate it sold; null when it didn't sell. */
export function daysOfCover(l: CoverLine, days: number): number | null {
  if (l.sold <= 0) return null;
  const perDay = l.sold / days;
  return Math.max(0, Math.max(0, l.sellable) + l.incoming) / perDay;
}

export type RebalanceMove = {
  variantId: string;
  fromLocationId: string;
  toLocationId: string;
  qty: number;
};

/**
 * Moves that cover each location's shortfall from others' spare, item by
 * item: the most short location is served first, from whichever has the
 * most to spare. What's left short after the moves is what to buy.
 */
export function planRebalance(lines: CoverLine[]): {
  moves: RebalanceMove[];
  /** Still short after the moves, per `${variantId}|${locationId}`. */
  toBuy: Map<string, number>;
} {
  const byItem = new Map<string, CoverLine[]>();
  for (const l of lines) {
    const list = byItem.get(l.variantId) ?? [];
    list.push(l);
    byItem.set(l.variantId, list);
  }

  const moves: RebalanceMove[] = [];
  const toBuy = new Map<string, number>();
  for (const [variantId, at] of byItem) {
    const spare = new Map(at.map((l) => [l.locationId, spareOf(l)]));
    const short = at
      .map((l) => ({ l, need: shortOf(l) }))
      .filter((s) => s.need > 0)
      .sort((a, b) => b.need - a.need);

    for (const s of short) {
      let need = s.need;
      const givers = at
        .filter((g) => g.locationId !== s.l.locationId)
        .sort(
          (a, b) =>
            (spare.get(b.locationId) ?? 0) - (spare.get(a.locationId) ?? 0),
        );
      for (const g of givers) {
        if (need <= 0) break;
        const can = spare.get(g.locationId) ?? 0;
        if (can <= 0) break;
        const qty = Math.min(can, need);
        moves.push({
          variantId,
          fromLocationId: g.locationId,
          toLocationId: s.l.locationId,
          qty,
        });
        spare.set(g.locationId, can - qty);
        need -= qty;
      }
      if (need > 0) toBuy.set(`${variantId}|${s.l.locationId}`, need);
    }
  }
  return { moves, toBuy };
}
