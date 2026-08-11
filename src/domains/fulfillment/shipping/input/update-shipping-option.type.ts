export type UpdateShippingOptionInput = {
  name?: string;
  countryCode?: string | null;
  states?: string[];
  price?: string | number;
  isActive?: boolean;
  sortOrder?: number;
};
