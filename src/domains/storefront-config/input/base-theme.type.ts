export type CreateBaseInput = {
  key: string;
  version?: number;
  theme?: Record<string, any>;
  ui?: Record<string, any>;
  seo?: Record<string, any>;
  header?: Record<string, any>;
  footer?: Record<string, any>;
  pages?: Record<string, any>;
  isActive?: boolean;
};

export type UpdateBaseInput = {
  key?: string;
  version?: number;
  theme?: Record<string, any>;
  ui?: Record<string, any>;
  seo?: Record<string, any>;
  header?: Record<string, any>;
  footer?: Record<string, any>;
  pages?: Record<string, any>;
  isActive?: boolean;
};
