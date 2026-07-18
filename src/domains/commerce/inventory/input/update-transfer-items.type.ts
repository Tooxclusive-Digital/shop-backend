export type UpdateTransferItemInput = {
  productVariantId: string;
  quantity: number;
};

export type UpdateTransferItemsInput = {
  items: UpdateTransferItemInput[];
};
