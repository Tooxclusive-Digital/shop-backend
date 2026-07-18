export type StoreVariantQueryInput = {
  storeId: string;
  search?: string;
  limit?: number;
  offset?: number;
  isActive?: boolean;
  requireStock?: boolean;
};
