import { sql, type SQL } from 'drizzle-orm';
import { inventoryItems } from 'src/infrastructure/drizzle/schema';

/**
 * What a customer can buy online of a variant: its sellable stock at the
 * store's online locations added up (available − reserved − safety stock,
 * each location floored at 0).
 *
 * An online order ships from one location, and checkout holds what that
 * location lacks wherever it is (InventoryAvailabilityService
 * .planOrderStock) for the merchant to move there: merchants move stock
 * between their locations to fill orders (LSA, 2026-12-07), so 4 at the
 * warehouse and 1 in Lekki sells 5. From 2026-11-18 until then the
 * website counted only the best single location, and a cart whose lines
 * sat in different shops failed at checkout.
 *
 * An aggregate over inventory_items rows, one per variant per location:
 * group by the variant, with the rows limited to the online locations.
 */
export const ONLINE_SELLABLE: SQL<number> = sql<number>`COALESCE(SUM(GREATEST(
  ${inventoryItems.available} - ${inventoryItems.reserved} - ${inventoryItems.safetyStock},
  0
)), 0)`;

/** Sellable stock per location, then per variant. */
export type StockByLocation = Map<string, Map<string, number>>;

/**
 * How many whole units `locationIds` can make between them. `parts` are
 * what one unit takes: a variant is its own one part, a bundle its
 * components, which may come from different locations (they're gathered
 * where the order ships from).
 */
export function mostAcrossLocations(
  parts: { variantId: string; quantity: number }[],
  stock: StockByLocation,
  locationIds: Iterable<string>,
): number {
  const ids = [...locationIds];
  if (!parts.length || !ids.length) return 0;
  let units = Infinity;
  for (const part of parts) {
    let have = 0;
    for (const id of ids) {
      have += Math.max(0, stock.get(id)?.get(part.variantId) ?? 0);
    }
    units = Math.min(units, Math.floor(have / Math.max(1, part.quantity)));
  }
  return Number.isFinite(units) ? units : 0;
}

/**
 * The merchant's own count, for the admin's product list: sellable stock
 * at every one of the locations added up, online or not. The same kind
 * of aggregate as ONLINE_SELLABLE.
 */
export const ADDED_UP_SELLABLE: SQL<number> = sql<number>`GREATEST(
  COALESCE(SUM(${inventoryItems.available}), 0)
    - COALESCE(SUM(${inventoryItems.reserved}), 0)
    - COALESCE(SUM(${inventoryItems.safetyStock}), 0),
  0
)`;

/**
 * A product's online stock: each of its variants at the online locations
 * added up. For a query over product_variants grouped by product, with no
 * join to inventory_items (the subquery reads it per variant).
 */
export function productOnlineSellable(locationIds: string[]): SQL<number> {
  return productSellable(locationIds);
}

/** The admin's product count: every location's stock, added up. */
export function productAddedUpSellable(locationIds: string[]): SQL<number> {
  return productSellable(locationIds);
}

/**
 * The outer columns are written out in full, not interpolated: drizzle
 * drops the table name from columns in a single-table select, and a bare
 * "id" inside the subquery would be inventory_items' own.
 */
function productSellable(locationIds: string[]): SQL<number> {
  const atLocations = locationIds.length
    ? sql`AND ii.location_id IN (${sql.join(
        locationIds.map((id) => sql`${id}`),
        sql`, `,
      )})`
    : sql``;
  return sql<number>`COALESCE(SUM((
    SELECT SUM(GREATEST(ii.available - ii.reserved - ii.safety_stock, 0))
    FROM inventory_items ii
    WHERE ii.company_id = "product_variants"."company_id"
      AND ii.product_variant_id = "product_variants"."id"
      ${atLocations}
  )), 0)`;
}
