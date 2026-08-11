export type CreateShippingOptionInput = {
  storeId: string;
  name: string;
  countryCode?: string | null;
  states?: string[];
  price?: string | number;
  isActive?: boolean;
  sortOrder?: number;
};
