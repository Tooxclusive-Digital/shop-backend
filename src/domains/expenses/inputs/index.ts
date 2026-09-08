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
  /** The span this payment covers, when it is not a one-off. Both null
   *  is the ordinary case; Profit & Loss spreads the amount across these
   *  days when they are set. */
  coversFrom?: string | null;
  coversTo?: string | null;
  categoryId: string;
  supplierId?: string | null;
  note?: string | null;
  /** S3 key, not a URL. Served through a signed URL on read. */
  receiptKey?: string | null;
}

export type UpdateExpenseInput = Partial<CreateExpenseInput>;

/** One spreadsheet row, before any of it has been validated. */
export interface BulkExpenseRowInput {
  spentAt?: unknown;
  amount?: unknown;
  category?: unknown;
  supplier?: unknown;
  note?: unknown;
  coversFrom?: unknown;
  coversTo?: unknown;
}

export interface BulkExpenseResult {
  imported: number;
  skipped: number;
  /** Row numbers are 1-based and count the header, so they match what
   *  the merchant sees in their spreadsheet. */
  errors: Array<{ row: number; message: string }>;
  createdCategories: string[];
  createdSuppliers: string[];
}

export interface ExpenseQueryInput {
  from?: string;
  to?: string;
  categoryId?: string;
  supplierId?: string;
  storeId?: string;
  limit?: number;
  offset?: number;
}
