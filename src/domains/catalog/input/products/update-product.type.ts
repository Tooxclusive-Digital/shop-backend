import type { DimensionUnit } from 'src/domains/catalog/dimension-units';
import {
  productStatusEnum,
  productTypeEnum,
  ProductLinkType,
} from 'src/infrastructure/drizzle/schema';
import { salesChannelEnum } from 'src/infrastructure/drizzle/schema/enum.schema';

export type UpdateProductImageInput = {
  // preferred: server-issued S3 key
  key?: string;
  url?: string;
  altText?: string;
  fileName?: string;
  mimeType?: string;
  position?: number;
};

export type UpdateProductInput = {
  storeId: string;
  name: string;
  description?: string;
  slug?: string;
  status?: (typeof productStatusEnum.enumValues)[number];
  productType?: (typeof productTypeEnum.enumValues)[number];
  isGiftCard?: boolean;
  seoTitle?: string;
  seoDescription?: string;
  metadata?: Record<string, any>;

  // Categories
  categoryIds?: string[];

  // Sales channels — if omitted, do not replace existing channel rows
  channels?: (typeof salesChannelEnum.enumValues)[number][];

  // Linked products
  links?: Partial<Record<ProductLinkType, string[]>>;

  // Images (client-uploaded keys) — if omitted, do not replace images
  images?: UpdateProductImageInput[];
  defaultImageIndex?: number;
  moq?: number;

  // Simple product "variant" fields (top-level), used when productType === 'simple'
  sku?: string;
  barcode?: string;
  regularPrice?: string;
  costPrice?: string | null;
  salePrice?: string;
  stockQuantity?: string;
  lowStockThreshold?: string;
  weight?: string;
  length?: string;
  width?: string;
  height?: string;
  // What length, width and height are in; weight is always kg.
  dimensionUnit?: DimensionUnit;
};
