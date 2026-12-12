import { sql } from 'drizzle-orm';
import type { db } from 'src/infrastructure/drizzle/types/drizzle';

/**
 * Stock in transit: dispatched on a transfer and not yet received,
 * written off or returned to the origin. It has left the sending
 * location (dispatch takes it out) and isn't in the receiving one's
 * stock yet, so without these lines stock on hand and its value come up
 * short by whatever is on the road.
 *
 * Only transfers whose stock has left the origin (stock_out): older ones
 * marked in transit before dispatch moved stock still count it at the
 * origin. Damaged units waiting for a decision are part of it: they
 * aren't in anyone's stock until a manager settles them.
 *
 * Shared by Stock in Transit, Stock on Hand and Stock Valuation, so the
 * three agree.
 */
export type InTransitLine = {
  transferId: string;
  reference: string;
  fromLocation: string;
  toLocation: string;
  /** When it left, for how long it has been on the road. */
  dispatchedAt: Date | null;
  product: string;
  variant: string;
  item: string;
  sku: string;
  sent: number;
  received: number;
  damaged: number;
  outstanding: number;
  unitPrice: number;
  /** Null when the variant has no cost price. */
  unitCost: number | null;
};

export async function loadInTransitLines(
  drizzle: db,
  opts: { companyId: string; storeId?: string; locationId?: string },
): Promise<InTransitLine[]> {
  const outstanding = sql`(ti.quantity_dispatched - ti.quantity_received - ti.quantity_written_off - ti.quantity_returned)`;

  const result = await drizzle.execute<{
    transfer_id: string;
    reference: string;
    from_location: string | null;
    to_location: string | null;
    dispatched_at: Date | string | null;
    product: string | null;
    variant: string | null;
    sku: string | null;
    sent: number;
    received: number;
    damaged: number;
    outstanding: number;
    unit_price: string | null;
    unit_cost: string | null;
  }>(sql`
    SELECT t.id AS transfer_id,
           coalesce(nullif(t.reference, ''), upper(left(t.id::text, 8))) AS reference,
           fl.name AS from_location,
           tl.name AS to_location,
           -- Stored without a zone, in UTC: said so, so it reads as the
           -- right instant whatever zone the server runs in.
           coalesce(t.dispatched_at, t.updated_at) AT TIME ZONE 'UTC' AS dispatched_at,
           p.name AS product,
           pv.title AS variant,
           pv.sku,
           ti.quantity_dispatched AS sent,
           ti.quantity_received AS received,
           ti.quantity_damaged AS damaged,
           ${outstanding} AS outstanding,
           pv.regular_price AS unit_price,
           pv.cost_price AS unit_cost
    FROM inventory_transfers t
    JOIN inventory_transfer_items ti ON ti.transfer_id = t.id
    LEFT JOIN inventory_locations fl ON fl.id = t.from_location_id
    LEFT JOIN inventory_locations tl ON tl.id = t.to_location_id
    LEFT JOIN product_variants pv ON pv.id = ti.product_variant_id
    LEFT JOIN products p ON p.id = pv.product_id
    WHERE t.company_id = ${opts.companyId}
      AND t.stock_out = true
      AND t.status <> 'cancelled'
      AND ${outstanding} > 0
      ${opts.storeId ? sql`AND (fl.store_id = ${opts.storeId} OR tl.store_id = ${opts.storeId})` : sql``}
      ${opts.locationId ? sql`AND (t.from_location_id = ${opts.locationId} OR t.to_location_id = ${opts.locationId})` : sql``}
    ORDER BY coalesce(t.dispatched_at, t.updated_at), t.id, p.name, pv.title
  `);

  return result.rows.map((r) => {
    const product = (r.product ?? '').trim() || '—';
    const variant = (r.variant ?? '').trim();
    return {
      transferId: r.transfer_id,
      reference: r.reference,
      fromLocation: (r.from_location ?? '').trim() || '—',
      toLocation: (r.to_location ?? '').trim() || '—',
      dispatchedAt: r.dispatched_at ? new Date(r.dispatched_at) : null,
      product,
      variant,
      item: variant ? `${product} — ${variant}` : product,
      sku: r.sku ?? '',
      sent: Number(r.sent ?? 0),
      received: Number(r.received ?? 0),
      damaged: Number(r.damaged ?? 0),
      outstanding: Number(r.outstanding ?? 0),
      unitPrice: Number(r.unit_price ?? 0),
      unitCost: r.unit_cost == null ? null : Number(r.unit_cost),
    };
  });
}

/** Whole days between two moments, never below 0. */
export function daysBetween(from: Date | null, to: Date): number | null {
  if (!from) return null;
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / 86_400_000));
}

/** The location name a report shows in-transit stock under. */
export const IN_TRANSIT_LOCATION = 'In transit';
