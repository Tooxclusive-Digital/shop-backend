export type UpdateCompanyInput = {
  name?: string;
  slug?: string;
  legalName?: string;
  country?: string;
  vatNumber?: string;
  defaultCurrency?: string;
  timezone?: string;
  defaultLocale?: string;
  billingEmail?: string;
  billingCustomerId?: string;
  billingProvider?: string;
  plan?: string;
  isActive?: boolean;
};
