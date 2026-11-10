export interface ListPaymentsQueryInput {
  storeId?: string;
  invoiceId?: string;
  orderId?: string;
  q?: string;
  /** Only records from this location, plus those with no location. */
  locationId?: string;
  withCount?: boolean;
  limit?: number;
  offset?: number;
}
