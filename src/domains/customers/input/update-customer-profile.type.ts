/**
 * Updates CUSTOMER PROFILE (billing/contact info), not login credentials.
 * Login email/password live in customer_credentials and are updated via
 * auth endpoints.
 */
export type UpdateCustomerProfileInput = {
  displayName?: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  /** Billing email used for invoices/receipts (NOT used for login). */
  billingEmail?: string;
  /** Optional: tax identity (VAT/TIN/etc) */
  taxId?: string;
  marketingOptIn?: boolean;
};
