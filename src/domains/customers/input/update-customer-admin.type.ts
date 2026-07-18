export type UpdateCustomerAdminInput = {
  displayName?: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  /** Billing email used for invoices/receipts (NOT used for login). */
  billingEmail?: string;
  /** Optional: tax identity (VAT/TIN/etc) */
  taxId?: string;
  marketingOptIn?: boolean;
  isActive: boolean;
};
