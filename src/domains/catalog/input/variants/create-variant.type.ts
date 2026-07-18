export type CreateVariantInput = {
  storeId: string;
  title?: string;
  sku?: string;
  barcode?: string;

  // Denormalised option values
  option1?: string;
  option2?: string;
  option3?: string;

  isActive?: boolean;

  // Pricing
  regularPrice: string;
  salePrice?: string;
  currency?: string; // e.g. "USD", "EUR"

  // Dimensions (global units, e.g. kg / cm)
  weight?: string;
  length?: string;
  width?: string;
  height?: string;

  metadata?: Record<string, any>;
};
