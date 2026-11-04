export interface ListPaymentsQueryInput {
  storeId?: string;
  invoiceId?: string;
  orderId?: string;
  q?: string;
  withCount?: boolean;
  limit?: number;
  offset?: number;
}
