/**
 * Matches what `mapProductsListToStorefront()` expects.
 */
export type ProductListRowStoreFront = {
  id: string;
  name: string;
  slug: string;
  /** The product's own description. Storefront list views (e.g. venam's
   * list layout) show a clamped line or two of it; the PDP has its own
   * detail mapper and doesn't read this. */
  description?: string | null;
  imageUrl: string | null;

  minPrice: number | null;
  maxPrice: number | null;
  minSalePrice: number | null;
  maxSalePrice: number | null;

  ratingCount: number;
  averageRating: number;

  categories?: {
    id: string;
    name: string;
    slug: string;
    parentId: string | null;
  }[];

  /** Total sellable units across active variants. */
  stock?: number;
};
