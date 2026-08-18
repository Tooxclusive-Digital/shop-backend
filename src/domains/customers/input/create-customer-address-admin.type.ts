export type CreateCustomerAddressAdminInput = {
  label?: string;
  addressee?: string;
  companyName?: string;
  firstName?: string;
  lastName?: string;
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
