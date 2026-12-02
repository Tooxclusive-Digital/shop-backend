// Mirrors catalog's BundleComponentSelection shape — declared locally by
// design so the cart module's input types stay self-contained.
export type BundleComponentSelectionInput = {
  componentProductId: string;
  variantId: string;
  /** Units of this variant per bundle (per-unit picks). */
  quantity?: number | null;
};

export type AddBundleItemInput = {
  bundleProductId: string;
  quantity: number;
  selections: BundleComponentSelectionInput[];
};
