import {
  productStatusEnum,
  productTypeEnum,
} from 'src/infrastructure/drizzle/schema';

export type ProductQueryInput = {
  storeId?: string;
  search?: string;
  // 'all' is a query-layer-only value (not a real product_status enum
  // member) meaning "don't filter by status at all" — every other value
  // filters to exactly that status, same as before.
  status?: (typeof productStatusEnum.enumValues)[number] | 'all';
  productType?: (typeof productTypeEnum.enumValues)[number];
  sort?:
    | 'newest'
    | 'oldest'
    | 'name_asc'
    | 'name_desc'
    | 'stock_desc'
    | 'stock_asc';
  limit?: number;
  offset?: number;
  categoryId?: string;
  /** A category's products in the merchant's own order (pinned first, then
   *  as dragged) rather than newest first. */
  order?: 'category';
  /**
   * Count stock at this one location instead of the locations online
   * checkout fulfils from. The Expo app sends the location the person is
   * working at, so its list says what's on their shelves.
   */
  locationId?: string;
  attr?: Record<string, string | string[]>;
};
