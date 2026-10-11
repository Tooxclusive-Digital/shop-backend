// shape matches ProductCard
export type StorefrontProduct = {
  id: string;
  name: string;
  slug: string;
  permalink: string;

  price: string;
  regular_price: string;
  sale_price: string | null;
  on_sale: boolean;

  price_html: string;

  /** The product's own description, as stored (may contain HTML). Listing
   * endpoints return it so a storefront can show a line or two per row;
   * it's the consumer's job to clamp or strip it. Empty string when the
   * product has none. */
  description: string;

  average_rating: string;
  rating_count: number;

  images: { src: string; alt?: string | null }[];
  tags: { name: string; slug?: string }[];

  /** Every category the product belongs to — unlike `tags` above (which
   * truncates to the first, for a card badge), this is the full list, so
   * a rail spanning several products can build a real filter-pill row
   * from it. Optional: listing paths that don't fetch categories at all
   * simply omit it, same as `tags` degrading to []. */
  categories?: {
    id: string;
    name: string;
    slug: string;
    parentId: string | null;
  }[];

  manage_stock: boolean;
  stock_quantity: number | null;
  stock_status: 'instock' | 'outofstock' | 'onbackorder';

  // Colour swatches + hover image-swap on the storefront card read these —
  // only populated for variable products.
  attributes: {
    id: number;
    name: string;
    slug: string;
    position: number;
    visible: boolean;
    variation: boolean;
    options: string[];
  }[];
  variations: {
    id: string;
    price: string;
    regular_price: string;
    sale_price: string;
    on_sale: boolean;
    manage_stock: boolean;
    stock_quantity: number;
    stock_status: 'instock' | 'outofstock' | 'onbackorder';
    weight: string;
    image: { id: string; src: string; alt: string | null } | null;
    attributes: { id: number; name: string; option: string }[];
    meta_data: { key: string; value: any }[];
  }[];
};
