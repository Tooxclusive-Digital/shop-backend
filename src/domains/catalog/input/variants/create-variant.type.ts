import type { DimensionUnit } from 'src/domains/catalog/dimension-units';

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
  /** What this variant costs the merchant, for margin and COGS. */
  costPrice?: string | null;
  salePrice?: string;
  currency?: string; // e.g. "USD", "EUR"

  // Dimensions (global units, e.g. kg / cm)
  weight?: string;
  length?: string;
  width?: string;
  height?: string;
  // What length, width and height are in; weight is always kg.
  dimensionUnit?: DimensionUnit;

  metadata?: Record<string, any>;
};
