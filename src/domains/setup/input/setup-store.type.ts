export type SetupDomainInput = {
  domain: string;
  isPrimary?: boolean;
};

export type SetupCreateStoreAndDomainInput = {
  // store
  name: string;
  slug: string;
  defaultCurrency?: string;
  defaultLocale?: string;
  isActive?: boolean;

  // domains
  domains: SetupDomainInput[];

  companySize?: string;
  industry?: string;
  useCase?: string;
  supportedCurrencies?: string[];
};
