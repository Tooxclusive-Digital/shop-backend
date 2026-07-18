export type CreateImageInput = {
  // NEW path: server-issued S3 key
  imageKey?: string;
  imageUrl?: string;

  // LEGACY path
  base64Image?: string;

  altText?: string;
  fileName?: string;
  mimeType?: string;
  position?: number;
  variantId?: string;
};
