export type GenerateProductContentInput = {
  storeId: string;
  name: string;
  description?: string;
  categoryNames?: string[];
  /** A bundle's contents, one line per included product. */
  bundleItems?: string[];
};
