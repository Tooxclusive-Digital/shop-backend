export type CreateTransferItemInput = {
  productVariantId: string;
  quantity: number;
};

export type CreateTransferInput = {
  fromLocationId: string;
  toLocationId: string;
  reference?: string;
  notes?: string;
  items: CreateTransferItemInput[];
};
