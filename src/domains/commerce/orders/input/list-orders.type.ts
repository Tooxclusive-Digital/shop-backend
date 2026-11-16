export type ListOrdersInput = {
  storeId: string;
  status?: string;
  channel?: string;
  search?: string;
  /** ISO datetime — only orders created at/after this instant. */
  fromDate?: string;
  /** Only records from this location; none means every location. */
  locationId?: string;
  /** Only this customer's orders. */
  customerId?: string;
  limit?: number;
  offset?: number;
};
