export interface ListInvoicesQueryInput {
  storeId?: string | null;
  orderId?: string;
  status?: string;
  type?: string;
  q?: string;
  /** Only records from this location, plus those with no location. */
  locationId?: string;
  offset?: number;
  limit?: number;
}
