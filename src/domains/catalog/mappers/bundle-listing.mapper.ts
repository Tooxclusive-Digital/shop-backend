import type { BundleListingSummary } from '../services/bundle-availability.service';
import { buildPriceHtmlRange } from './product.mapper';

type ListingItem = { id: string | number };

/**
 * Writes bundles' real price and stock over what a listing computed from
 * their placeholder variant (₦0.00, out of stock). Items that aren't
 * bundles pass through untouched.
 *
 * Listings differ in shape — a collection card carries stock fields, a
 * linked-product card only price_html and on_sale — so only the fields an
 * item already has are written, and none are added.
 */
export function applyBundleListingSummaries<T extends ListingItem>(
  items: T[],
  summaries: Map<string, BundleListingSummary>,
  currency: string = 'NGN',
  /** How the listing writes a price range in price_html, if not currency-formatted. */
  formatRange: (min: number, max: number) => string = (min, max) =>
    buildPriceHtmlRange(min, max, currency),
): T[] {
  if (!summaries.size) return items;

  return items.map((item) => {
    const summary = summaries.get(String(item.id));
    if (!summary) return item;

    const next: Record<string, unknown> = { ...item };
    const has = (key: string) => key in item;

    if (has('stock_quantity')) next.stock_quantity = summary.stock;
    if (has('stock_status')) {
      next.stock_status = summary.stock > 0 ? 'instock' : 'outofstock';
    }

    if (summary.price) {
      const { regularMin, regularMax, min, max } = summary.price;
      // The bundle discount is a real saving against buying the items
      // separately, so it reads like any other sale: separate price
      // struck through, bundle price after it.
      const onSale = min < regularMin;

      if (has('price')) next.price = String(min);
      if (has('regular_price')) next.regular_price = String(regularMin);
      if (has('sale_price')) {
        const empty =
          (item as Record<string, unknown>).sale_price === null ? null : '';
        next.sale_price = onSale ? String(min) : empty;
      }
      if (has('on_sale')) next.on_sale = onSale;
      if (has('price_html')) {
        const bundlePrice = formatRange(min, max);
        next.price_html = onSale
          ? `<del>${formatRange(regularMin, regularMax)}</del> <ins>${bundlePrice}</ins>`
          : bundlePrice;
      }
    }

    return next as T;
  });
}
