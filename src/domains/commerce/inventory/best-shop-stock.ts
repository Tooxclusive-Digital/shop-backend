import { sql, type SQL } from 'drizzle-orm';
import { inventoryItems } from 'src/infrastructure/drizzle/schema';

/**
 * What a customer can buy online of a variant: its sellable stock at the
 * best single shop that ships online orders (available − reserved − safety
 * stock, floored at 0).
 *
 * An online order ships from one shop, and the cart checks that one shop
 * can send the whole quantity (CartItemMutationService.onlineOriginFor).
 * Adding the shops together promised what couldn't be sent: 4 at the
 * warehouse and 1 in Lekki showed 5, and the cart refused 5. Shops in
 * different cities make moving stock to fill an order a cost and a delay,
 * so that stays the merchant's call, by hand (Tyler, 2026-11-18).
 *
 * An aggregate over inventory_items rows, one per variant per shop: group
 * by the variant, with the rows limited to the online shops.
 */
export const BEST_SHOP_SELLABLE: SQL<number> = sql<number>`COALESCE(MAX(GREATEST(
  ${inventoryItems.available} - ${inventoryItems.reserved} - ${inventoryItems.safetyStock},
  0
)), 0)`;

/** Sellable stock per location, then per variant. */
export type StockByLocation = Map<string, Map<string, number>>;

/**
 * How many whole units one location can send, at the best of
 * `locationIds`. `parts` are what one unit takes: a variant is its own one
 * part, a bundle its components, which must all come from that location.
 * 0 when no location has them all.
 */
export function mostFromOneLocation(
  parts: { variantId: string; quantity: number }[],
  stock: StockByLocation,
  locationIds: Iterable<string>,
): number {
  if (!parts.length) return 0;
  let best = 0;
  for (const locationId of locationIds) {
    const at = stock.get(locationId);
    if (!at) continue;
    let units = Infinity;
    for (const part of parts) {
      const have = Math.max(0, at.get(part.variantId) ?? 0);
      units = Math.min(units, Math.floor(have / Math.max(1, part.quantity)));
    }
    best = Math.max(best, units);
  }
  return best;
}

/**
 * The merchant's own count, for the admin's product list: sellable stock
 * at every one of the locations added up. Not what a shopper can buy.
 * The same kind of aggregate as BEST_SHOP_SELLABLE.
 */
export const ADDED_UP_SELLABLE: SQL<number> = sql<number>`GREATEST(
  COALESCE(SUM(${inventoryItems.available}), 0)
    - COALESCE(SUM(${inventoryItems.reserved}), 0)
    - COALESCE(SUM(${inventoryItems.safetyStock}), 0),
  0
)`;

/**
 * A product's online stock: each of its variants' best shop, added up.
 * For a query over product_variants grouped by product, with no join to
 * inventory_items (the subquery reads it per variant).
 */
export function productBestShopSellable(locationIds: string[]): SQL<number> {
  return productSellable(locationIds, sql.raw('MAX'));
}

/** The admin's product count: every location's stock, added up. */
export function productAddedUpSellable(locationIds: string[]): SQL<number> {
  return productSellable(locationIds, sql.raw('SUM'));
}

/**
 * The outer columns are written out in full, not interpolated: drizzle
 * drops the table name from columns in a single-table select, and a bare
 * "id" inside the subquery would be inventory_items' own.
 */
function productSellable(locationIds: string[], perVariant: SQL): SQL<number> {
  const atShops = locationIds.length
    ? sql`AND ii.location_id IN (${sql.join(
        locationIds.map((id) => sql`${id}`),
        sql`, `,
      )})`
    : sql``;
  return sql<number>`COALESCE(SUM((
    SELECT ${perVariant}(GREATEST(ii.available - ii.reserved - ii.safety_stock, 0))
    FROM inventory_items ii
    WHERE ii.company_id = "product_variants"."company_id"
      AND ii.product_variant_id = "product_variants"."id"
      ${atShops}
  )), 0)`;
}
