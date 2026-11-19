import type { DimensionUnit } from 'src/domains/catalog/dimension-units';
import {
  productStatusEnum,
  productTypeEnum,
  ProductLinkType,
} from 'src/infrastructure/drizzle/schema';
import { salesChannelEnum } from 'src/infrastructure/drizzle/schema/enum.schema';

export type CreateProductImageInput = {
  // preferred: server-issued S3 key (safe + validates ownership).
  // Optional — kept existing images are re-submitted by url only.
  key?: string;
  url?: string;
  altText?: string;
  fileName?: string;
  mimeType?: string;
  position?: number;
};

export type CreateProductInput = {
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

  // Sales channels — which surfaces this product is sellable/visible on
  // (storefront, POS, ...). Omit to default to every channel.
  channels?: (typeof salesChannelEnum.enumValues)[number][];

  // Linked products
  links?: Partial<Record<ProductLinkType, string[]>>;

  // Images (client-uploaded to S3)
  images?: CreateProductImageInput[];
  defaultImageIndex?: number;
  moq?: number;

  // Simple product "variant" fields (top-level) — sku/regularPrice/salePrice
  // also apply to bundles; the rest only for real physical simple products.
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
