// A null clears the field; undefined leaves it as it is. line1, city and
// country can't be empty on an address, so a null there is ignored.
export type UpdateCustomerAddressAdminInput = {
  label?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  line1?: string;
  line2?: string | null;
  city?: string;
  state?: string | null;
  postalCode?: string | null;
  country?: string;
  phone?: string | null;
  isDefaultBilling?: boolean;
  isDefaultShipping?: boolean;
  addressee?: string | null; // "Procurement Manager", "Accounts Payable"
  companyName?: string | null; // "Acme Corporation"
};
