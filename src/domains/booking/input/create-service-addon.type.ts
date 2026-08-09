export type CreateServiceAddonInput = {
  storeId: string;
  name: string;
  description?: string;
  priceMinor: number;
  currency?: string;
  sortOrder?: number;
  isActive?: boolean;
};
