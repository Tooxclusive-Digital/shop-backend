export type VariantQueryInput = {
  productId?: string;
  search?: string; // matches title or sku
  isActive?: boolean;
  limit?: number;
  offset?: number;
};
