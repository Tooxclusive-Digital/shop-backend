export type CreateServiceAddonInput = {
  storeId: string;
  name: string;
  description?: string;
  priceMinor: number;
  sortOrder?: number;
  isActive?: boolean;
};
