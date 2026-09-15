export type ProductSpecInput = {
  /** Storefront block this belongs to: "dimensions", "layers", null. */
  group?: string | null;
  /** Machine name. Derived from the label when the caller omits it. */
  key?: string;
  label: string;
  value: string;
  unit?: string | null;
  position?: number;
};
