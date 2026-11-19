import type { DimensionUnit } from 'src/domains/catalog/dimension-units';

export type UpdateVariantInput = {
  // Status
  removeSalePrice: boolean;

  // Identity
  title?: string;
  sku?: string;
  barcode?: string;
  option1?: string;
  option2?: string;
  option3?: string;

  // Pricing (numeric strings)
  regularPrice?: string;
  costPrice?: string | null;
  salePrice?: string;

  // Dimensions (numeric strings)
  weight?: string;
  length?: string;
  width?: string;
  height?: string;
  // What length, width and height are in; weight is always kg.
  dimensionUnit?: DimensionUnit;

  // Metadata
  metadata?: Record<string, unknown>;

  // Image
  base64Image?: string;
  imageAltText?: string;
  imageFileName?: string;
  imageMimeType?: string;

  // Inventory
  stockQuantity?: number;
  safetyStock?: number;
  lowStockThreshold?: number;

  // NEW (S3 client-uploaded)
  imageKey?: string;
  imageUrl?: string;
  imagePosition?: number;

  /** Point this variant at an existing product-gallery image instead of
   * uploading a new one — id of a productImages row already attached to
   * this variant's product. Mutually exclusive with imageKey/base64Image. */
  existingImageId?: string;
};
