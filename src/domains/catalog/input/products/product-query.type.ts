import {
  productStatusEnum,
  productTypeEnum,
} from 'src/infrastructure/drizzle/schema';

export type ProductQueryInput = {
  storeId?: string;
  search?: string;
  status?: (typeof productStatusEnum.enumValues)[number];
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
