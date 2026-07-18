export type ListInventoryMovementsInput = {
  limit?: number;
  offset?: number;
  storeId?: string;
  locationId?: string;
  orderId?: string;
  refType?: string;
  refId?: string;
  productVariantId?: string;
  type?: string;
  types?: string[];
  q?: string;
  from?: string;
  to?: string;
};
