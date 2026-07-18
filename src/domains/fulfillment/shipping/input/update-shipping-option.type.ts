export type UpdateShippingOptionInput = {
  name?: string;
  states?: string[];
  price?: string | number;
  isActive?: boolean;
  sortOrder?: number;
};
