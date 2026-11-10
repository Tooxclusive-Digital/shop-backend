export type GetQuotesQueryInput = {
  storeId: string;
  search?: string;
  status?: 'new' | 'in_progress' | 'converted' | 'archived' | 'all';
  includeArchived?: boolean;
  /** Only records from this location, plus those with no location. */
  locationId?: string;
  offset?: number;
  limit?: number;
};
