export type CreatePickupLocationInput = {
  storeId: string;
  inventoryLocationId: string;
  name: string;
  address1: string;
  state: string;
  address2?: string | null;
  instructions?: string | null;
  isActive?: boolean | null;
};
