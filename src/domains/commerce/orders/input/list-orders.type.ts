export type ListOrdersInput = {
  storeId: string;
  status?: string;
  channel?: string;
  search?: string;
  /** ISO datetime — only orders created at/after this instant. */
  fromDate?: string;
  /** Only records from this location, plus those with no location. */
  locationId?: string;
  limit?: number;
  offset?: number;
};
