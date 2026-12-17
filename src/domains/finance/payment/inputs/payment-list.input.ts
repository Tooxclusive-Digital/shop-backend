export interface ListPaymentsQueryInput {
  storeId?: string;
  invoiceId?: string;
  orderId?: string;
  q?: string;
  /** Only records from this location; none means every location. */
  locationId?: string;
  /** Only payments made one of these ways. */
  method?: string[];
  withCount?: boolean;
  limit?: number;
  offset?: number;
}
