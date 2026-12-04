export type BundleComponentSelection = {
  /** The item's id (bundle_components row), or, from older clients, its
   * product's id. */
  componentProductId: string;
  /** Set on picks a bundle line recorded; wins over componentProductId. */
  slotId?: string | null;
  variantId: string;
  /** Units of this variant per bundle; see normaliseBundleSelections. */
  quantity?: number | null;
};
