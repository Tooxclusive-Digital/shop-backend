export interface CreateExpenseCategoryInput {
  name: string;
}

export interface UpdateExpenseCategoryInput {
  name?: string;
  isActive?: boolean;
}

export interface CreateSupplierInput {
  name: string;
}

export interface UpdateSupplierInput {
  name?: string;
  isActive?: boolean;
}

export interface CreateExpenseInput {
  storeId?: string | null;
  /** ISO date, no time — a merchant records the day they spent it. */
  spentAt: string;
  amount: string;
  currency?: string;
  categoryId: string;
  supplierId?: string | null;
  note?: string | null;
  /** S3 key, not a URL. Served through a signed URL on read. */
  receiptKey?: string | null;
}

export type UpdateExpenseInput = Partial<CreateExpenseInput>;

export interface ExpenseQueryInput {
  from?: string;
  to?: string;
  categoryId?: string;
  supplierId?: string;
  storeId?: string;
  limit?: number;
  offset?: number;
}
