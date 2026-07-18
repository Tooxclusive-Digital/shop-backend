export type BlogPostsAdminQueryInput = {
  status?: 'draft' | 'published';
  storeId?: string;
  search?: string;
  limit?: number;
  offset?: number;
};
