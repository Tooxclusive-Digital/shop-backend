export type BundleComponentInput = {
  componentProductId: string;
  quantity: number;
  /** Variants shoppers may pick; null or empty offers every active one. */
  allowedVariantIds?: string[] | null;
};

export type BundlePricingInput = {
  discountPercent: number;
  /** 'fixed' sells the set at fixedPrice whatever is picked. */
  priceMode?: 'discount' | 'fixed';
  fixedPrice?: number | null;
  /** Option names (e.g. "Size") picked once for every item. */
  sharedOptions?: string[];
};
