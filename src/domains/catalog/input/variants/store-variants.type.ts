export type StoreVariantQueryInput = {
  storeId: string;
  /** When given, `available` is scoped to this location instead of
   * summed across every location in the store. */
  locationId?: string;
  search?: string;
  limit?: number;
  offset?: number;
  isActive?: boolean;
  requireStock?: boolean;
};
