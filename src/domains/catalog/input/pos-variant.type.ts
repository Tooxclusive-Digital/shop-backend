// src/domains/catalog/types/pos-variant.type.ts
export type POSVariant = {
  id: string;
  title: string | null;
  sku: string | null;
  barcode: string | null;
  productName: string | null;
  imageUrl: string | null;
  suggestedUnitPrice: number | null;
  available: number;
  label: string;
  /** Every category (Collection) the underlying product belongs to —
   * plural, since product_categories is many-to-many. The POS grid
   * filters by this rather than a separate per-category endpoint;
   * GET /catalog/categories still supplies the tab list itself. */
  categoryIds: string[];
  /** A bundle: `id` is its placeholder variant; the till asks for picks. */
  isBundle?: boolean;
  bundleProductId?: string;
};

export type POSVariantQuery = {
  storeId: string;
  locationId: string;
  search?: string;
  limit?: number;
  offset?: number;
  /** Add the store's bundles on the first page (tills that can sell them). */
  includeBundles?: boolean;
};
