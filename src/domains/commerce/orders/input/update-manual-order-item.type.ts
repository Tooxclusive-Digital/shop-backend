export type UpdateManualOrderItemInput = {
  orderId: string;
  itemId: string;
  quantity?: number;
  unitPrice?: number;
  name?: string;
  sku?: string | null;
  attributes?: any;
};
