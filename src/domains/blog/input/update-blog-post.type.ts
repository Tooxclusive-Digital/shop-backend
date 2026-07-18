export type UpdateBlogPostProductInput = {
  productId: string;
  sortOrder?: number;
};

export type UpdateBlogPostInput = {
  storeId?: string;
  title?: string;
  slug?: string;
  excerpt?: string;
  coverImageUrl?: string;
  content?: string;
  status?: 'draft' | 'published';
  isFeatured?: boolean;
  seoTitle?: string;
  seoDescription?: string;
  focusKeyword?: string;
  base64CoverImage?: string;
  coverImageAltText?: string;
  /**
   * If provided, replaces ALL linked products for the post.
   * Omit to keep existing links unchanged.
   */
  products?: UpdateBlogPostProductInput[];
};
