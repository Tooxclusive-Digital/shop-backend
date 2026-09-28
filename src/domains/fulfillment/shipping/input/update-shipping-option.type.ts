import type {
  ShippingPricingMode,
  WeightTierInput,
} from '../pricing/shipping-option-pricing';

export type UpdateShippingOptionInput = {
  name?: string;
  countryCode?: string | null;
  states?: string[];
  price?: string | number;
  pricingMode?: ShippingPricingMode;
  /**
   * When present, replaces the option's weight bands wholesale. Omit to
   * leave the existing bands untouched.
   */
  weightTiers?: WeightTierInput[];
  /** Null clears the free-shipping rule; omit to leave it unchanged. */
  freeShippingThreshold?: string | number | null;
  isActive?: boolean;
  sortOrder?: number;
};
