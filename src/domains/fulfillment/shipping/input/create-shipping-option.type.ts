export type CreateShippingOptionInput = {
  storeId: string;
  name: string;
  states?: string[];
  price?: string | number;
  isActive?: boolean;
  sortOrder?: number;
};
