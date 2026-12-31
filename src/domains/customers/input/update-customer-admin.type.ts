// A null clears the field; undefined leaves it as it is.
export type UpdateCustomerAdminInput = {
  displayName?: string;
  companyName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  phone?: string | null;
  /** Billing email used for invoices/receipts (NOT used for login). */
  billingEmail?: string | null;
  /** Optional: tax identity (VAT/TIN/etc) */
  taxId?: string | null;
  marketingOptIn?: boolean;
  isActive?: boolean;
};
