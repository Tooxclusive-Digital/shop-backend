export type CreateCompanyInput = {
  // ---- Company Information ----
  companyName: string;
  slug: string; // e.g. "my-store"
  country: string;
  /** What the merchant says they will use the platform for. Drives the
   *  bookings entitlement — see companies.service.ts's createCompany. */
  useCase?: string;

  // ---- User (Owner) Information ----
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  /** Accepted but unused — the service never reads it, and signup no
   *  longer asks for it. Kept so an older client still type-checks. */
  passwordConfirmation?: string;

  // ---- Optional Role override ----
  role?: string; // defaults to "owner" internally
  allowMarketingEmails?: boolean;
};
