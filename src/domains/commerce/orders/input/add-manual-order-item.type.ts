export type AddManualOrderItemInput = {
  orderId: string;
  variantId: string;
  quantity: number;
  unitPrice?: number; // optional, backend derives from variant if not provided
  name?: string;
  sku?: string | null;
  attributes?: any;
};
