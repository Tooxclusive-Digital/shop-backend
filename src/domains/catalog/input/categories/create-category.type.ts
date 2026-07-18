export type CreateCategoryInput = {
  storeId: string;
  name: string;
  slug?: string;
  description?: string;
  parentId?: string;
  isActive?: boolean;
  metadata?: Record<string, any>;
  imageMediaId?: string;

  // presigned upload support
  uploadKey?: string;
  uploadUrl?: string;
  imageFileName?: string;
  imageMimeType?: string;
  imageAltText?: string;

  afterContentHtml?: string;
  metaTitle?: string;
  metaDescription?: string;

  // legacy
  base64Image?: string;
};
