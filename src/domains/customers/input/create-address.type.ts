export type CreateCustomerAddressInput = {
  label?: string;
  firstName?: string;
  lastName?: string;
  addressee?: string;
  companyName?: string;
  line1: string;
  line2?: string;
  city: string;
  state?: string;
  postalCode?: string;
  country: string;
  phone?: string;
  isDefaultBilling?: boolean;
  isDefaultShipping?: boolean;
};
