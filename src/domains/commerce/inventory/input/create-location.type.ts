import { NGRegionCode } from 'src/common/utils/ng-region-codes';

export type CreateLocationInput = {
  storeId: string;
  name: string;
  code?: string;
  type: string; // "warehouse" | "store" | "dropship" | etc.
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  region?: NGRegionCode;
  postalCode?: string;
  country?: string;
  isActive?: boolean;
  isDefault?: boolean;
};
