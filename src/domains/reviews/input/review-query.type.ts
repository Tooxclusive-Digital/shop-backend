export type ReviewQueryInput = {
  storeId?: string;
  productId?: string;
  isApproved?: string; // "true" | "false"
  search?: string; // author name/email/review
  limit?: number;
  offset?: number;
};
