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

  average_rating: string;
  rating_count: number;

  images: { src: string; alt?: string | null }[];
  tags: { name: string; slug?: string }[];

  manage_stock: boolean;
  stock_quantity: number | null;
  stock_status: 'instock' | 'outofstock' | 'onbackorder';
};
