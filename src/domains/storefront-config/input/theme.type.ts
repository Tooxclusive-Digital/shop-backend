export type CreateThemeInput = {
  key: string;
  version?: number;
  theme?: Record<string, any>;
  ui?: Record<string, any>;
  seo?: Record<string, any>;
  header?: Record<string, any>;
  footer?: Record<string, any>;
  pages?: Record<string, any>;
  isActive?: boolean;
  displayName?: string;
  description?: string;
  previewImageUrl?: string;
  isPremium?: boolean;
};

export type UpdateThemeInput = {
  key?: string;
  version?: number;
  theme?: Record<string, any>;
  ui?: Record<string, any>;
  seo?: Record<string, any>;
  header?: Record<string, any>;
  footer?: Record<string, any>;
  pages?: Record<string, any>;
  isActive?: boolean;
  displayName?: string;
  description?: string;
  previewImageUrl?: string;
  isPremium?: boolean;
};
