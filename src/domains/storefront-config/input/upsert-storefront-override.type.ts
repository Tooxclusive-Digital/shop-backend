export type UpsertStorefrontOverrideInput = {
  status?: 'draft' | 'published';
  baseId?: string;
  themeId?: string | null;
  theme?: unknown;
  ui?: unknown;
  seo?: unknown;
  header?: unknown;
  footer?: unknown;
  pages?: unknown;
};
