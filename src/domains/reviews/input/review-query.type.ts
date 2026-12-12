export type ReviewQueryInput = {
  storeId?: string;
  productId?: string;
  isApproved?: string; // "true" | "false"
  search?: string; // author, review, product/service, order number
  verified?: string; // "true" | "false"
  limit?: number;
  offset?: number;
};
