export type GetQuotesQueryInput = {
  storeId: string;
  search?: string;
  status?: 'new' | 'in_progress' | 'converted' | 'archived' | 'all';
  includeArchived?: boolean;
  /** Only records from this location; none means every location. */
  locationId?: string;
  offset?: number;
  limit?: number;
};
