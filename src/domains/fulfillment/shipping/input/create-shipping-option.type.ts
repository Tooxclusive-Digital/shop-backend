import type {
  ShippingPricingMode,
  WeightTierInput,
} from '../pricing/shipping-option-pricing';

export type CreateShippingOptionInput = {
  storeId: string;
  name: string;
  countryCode?: string | null;
  states?: string[];
  price?: string | number;
  pricingMode?: ShippingPricingMode;
  /** Required (non-empty) when pricingMode is 'weight'. */
  weightTiers?: WeightTierInput[];
  /** Null or omitted = no free-shipping rule. */
  freeShippingThreshold?: string | number | null;
  isActive?: boolean;
  sortOrder?: number;
};
