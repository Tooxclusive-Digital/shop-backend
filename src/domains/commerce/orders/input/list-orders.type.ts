export type ListOrdersInput = {
  storeId: string;
  status?: string;
  channel?: string;
  search?: string;
  /** ISO datetime — only orders created at/after this instant. */
  fromDate?: string;
  limit?: number;
  offset?: number;
};
