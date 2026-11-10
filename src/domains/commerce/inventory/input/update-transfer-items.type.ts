export type UpdateTransferItemInput = {
  productVariantId: string;
  quantity: number;
  /** Store to store: the destination store's variant. */
  toVariantId?: string | null;
};

export type UpdateTransferItemsInput = {
  items: UpdateTransferItemInput[];
};
