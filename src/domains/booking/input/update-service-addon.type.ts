export type UpdateServiceAddonInput = {
  name?: string;
  description?: string;
  priceMinor?: number;
  sortOrder?: number;
  isActive?: boolean;
  requiresText?: boolean;
  textLabel?: string;
  requiresAddonId?: string;
};
