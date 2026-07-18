export enum BlogPostStatus {
  DRAFT = 'draft',
  PUBLISHED = 'published',
}

export type BlogPostProductInput = {
  productId: string;
  sortOrder?: number;
};

export type CreateBlogPostInput = {
  storeId: string;
  title: string;
  slug: string;
  excerpt?: string;
  coverImageUrl?: string;
  content: string;
  status?: BlogPostStatus;
  isFeatured?: boolean;
  seoTitle?: string;
  seoDescription?: string;
  focusKeyword?: string;
  products?: BlogPostProductInput[];
  base64CoverImage?: string;
  coverImageAltText?: string;
};
