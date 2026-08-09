export type CreateServiceCategoryInput = {
  storeId: string;
  name: string;
  slug?: string;
  description?: string;
  sortOrder?: number;
  isActive?: boolean;
};
