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

  /** e.g. Color/Size options, for the storefront grid's filter sidebar. */
  attributes?: {
    name: string;
    slug: string;
    position: number;
    options: string[];
  }[];

  /** Lets the storefront grid swap a card's image when a color/size
   * swatch is selected, without a PDP navigation. */
  variations?: {
    id: string;
    image: { id: string; src: string; alt: string | null } | null;
    attributes: { id: number; name: string; option: string }[];
  }[];
};
