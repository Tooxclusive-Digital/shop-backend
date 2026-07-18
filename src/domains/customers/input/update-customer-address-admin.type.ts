import { NGRegionCode } from 'src/common/utils/ng-region-codes';

export type UpdateCustomerAddressAdminInput = {
  label?: string;
  firstName?: string;
  lastName?: string;
  line1?: string;
  line2?: string;
  city?: string;
  state?: NGRegionCode;
  postalCode?: string;
  country?: string;
  phone?: string;
  isDefaultBilling?: boolean;
  isDefaultShipping?: boolean;
  addressee?: string; // "Procurement Manager", "Accounts Payable"
  companyName?: string; // "Acme Corporation"
};
