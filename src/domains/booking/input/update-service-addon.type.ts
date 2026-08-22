export type UpdateServiceAddonInput = {
  name?: string;
  description?: string;
  priceMinor?: number;
  sortOrder?: number;
  isActive?: boolean;
  requiresText?: boolean;
  responseType?: 'text' | 'address' | 'notes';
  textLabel?: string;
  requiresAddonId?: string;
};
