/**
 * Matches what `mapProductsListToStorefront()` expects.
 */
export type ProductListRowStoreFront = {
  id: string;
  name: string;
  slug: string;
  imageUrl: string | null;

  minPrice: number | null;
  maxPrice: number | null;
  minSalePrice: number | null;
  maxSalePrice: number | null;

  ratingCount: number;
  averageRating: number;

  categories?: { id: string; name: string }[];

  /** Total sellable units across active variants. */
  stock?: number;
};
