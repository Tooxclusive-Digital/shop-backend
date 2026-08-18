export type UpdateCustomerAddressAdminInput = {
  label?: string;
  firstName?: string;
  lastName?: string;
  line1?: string;
  line2?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  phone?: string;
  isDefaultBilling?: boolean;
  isDefaultShipping?: boolean;
  addressee?: string; // "Procurement Manager", "Accounts Payable"
  companyName?: string; // "Acme Corporation"
};
