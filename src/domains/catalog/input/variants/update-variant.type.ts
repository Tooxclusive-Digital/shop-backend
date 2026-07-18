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
  salePrice?: string;

  // Dimensions (numeric strings)
  weight?: string;
  length?: string;
  width?: string;
  height?: string;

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
};
