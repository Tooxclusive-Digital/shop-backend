export interface ListPaymentsQueryInput {
  storeId?: string;
  invoiceId?: string;
  orderId?: string;
  q?: string;
  /** Only records from this location; none means every location. */
  locationId?: string;
  withCount?: boolean;
  limit?: number;
  offset?: number;
}
