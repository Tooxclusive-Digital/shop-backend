export type ListOrdersInput = {
  storeId: string;
  status?: string;
  channel?: string;
  search?: string;
  limit?: number;
  offset?: number;
};
