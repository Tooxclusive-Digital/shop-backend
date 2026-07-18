export type POSCheckoutInput = {
  storeId: string;
  currency?: string;
  originInventoryLocationId: string;

  applyVat: boolean;

  items: {
    variantId: string;
    quantity: number;
    unitPrice?: number | null;
  }[];

  customItems: {
    name: string;
    quantity: number;
    unitPrice: number;
    note?: string | null;
  }[];

  discounts: {
    label: string;
    amount: number; // major
  }[];

  paymentMethod: 'cash' | 'pos_machine' | 'bank_transfer';

  customer?: {
    name?: string | null;
    phone?: string | null;
    email?: string | null;
  } | null;

  note?: string | null;
};
