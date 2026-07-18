export type SeoEntityType = 'product' | 'category' | 'blogPost';

export type GenerateSeoInput = {
  entityType: SeoEntityType;
  storeId: string;

  // product / category
  name?: string;
  description?: string;
  categoryNames?: string[];

  // blogPost
  title?: string;
  excerpt?: string;
  content?: string;
};
