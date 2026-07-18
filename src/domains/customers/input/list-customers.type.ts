export type ListCustomersInput = {
  storeId?: string;
  search?: string;
  includeInactive?: boolean; // applies to customers only
  includeSubscribers?: boolean;
  includeCustomers?: boolean;
  // Mirrors the DTO's type-level declarations: these are defaulted by the
  // DTO's transforms, so they always arrive populated at the service.
  type: 'all' | 'customer' | 'subscriber';
  marketingStatus?: 'subscribed' | 'unsubscribed' | 'pending';
  onlyInactive?: boolean;
  limit: number;
  offset: number;
};
