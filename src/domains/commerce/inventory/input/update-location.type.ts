export type UpdateLocationInput = {
  storeId?: string;
  name?: string;
  code?: string;
  type?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  region?: string;
  postalCode?: string;
  country?: string;
  isActive?: boolean;
  isDefault?: boolean;
  fulfillsOnlineOrders?: boolean;
};
