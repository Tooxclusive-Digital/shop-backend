export type CreateCompanyInput = {
  // ---- Company Information ----
  companyName: string;
  slug: string; // e.g. "my-store"
  country: string;

  // ---- User (Owner) Information ----
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  passwordConfirmation: string;

  // ---- Optional Role override ----
  role?: string; // defaults to "owner" internally
  allowMarketingEmails?: boolean;
};
