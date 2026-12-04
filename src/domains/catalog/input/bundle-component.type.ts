export type BundleComponentInput = {
  componentProductId: string;
  quantity: number;
  /** Variants shoppers may pick; null or empty offers every active one. */
  allowedVariantIds?: string[] | null;
  /** Two or more products: shoppers pick one of them for this item. */
  choiceProductIds?: string[] | null;
  /** The item's name; empty reads it from the products' names. */
  label?: string | null;
  /** The name of the pick between the products, e.g. "Scent". */
  choiceLabel?: string | null;
};

export type BundlePricingInput = {
  discountPercent: number;
  /** 'fixed' sells the set at fixedPrice whatever is picked. */
  priceMode?: 'discount' | 'fixed';
  fixedPrice?: number | null;
  /** Option names (e.g. "Size") picked once for every item. */
  sharedOptions?: string[];
};
