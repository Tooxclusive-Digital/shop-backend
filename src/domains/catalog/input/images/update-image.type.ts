export type UpdateImageInput = {
  altText?: string;
  position?: number;
  variantId?: string | null; // null → unassign
  base64Image?: string;
};
