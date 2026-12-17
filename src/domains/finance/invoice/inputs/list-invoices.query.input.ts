export interface ListInvoicesQueryInput {
  storeId?: string | null;
  orderId?: string;
  status?: string;
  type?: string;
  q?: string;
  /** Only records from this location; none means every location. */
  locationId?: string;
  offset?: number;
  limit?: number;
}
