export type CreateTransferItemInput = {
  productVariantId: string;
  quantity: number;
  /** Store to store: the destination store's variant. */
  toVariantId?: string | null;
};

export type CreateTransferInput = {
  fromLocationId: string;
  toLocationId: string;
  reference?: string;
  notes?: string;
  items: CreateTransferItemInput[];
};
