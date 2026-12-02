export type BundleComponentSelection = {
  componentProductId: string;
  variantId: string;
  /** Units of this variant per bundle; see normaliseBundleSelections. */
  quantity?: number | null;
};
