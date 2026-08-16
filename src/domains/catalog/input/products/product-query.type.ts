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
  attr?: Record<string, string | string[]>;
};
