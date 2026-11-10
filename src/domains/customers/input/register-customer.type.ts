import { CreateCustomerAddressInput } from './create-address.type';

export type RegisterCustomerInput = {
  email: string;
  password: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  marketingOptIn?: boolean;
};

export type CreateCustomerInput = {
  storeId: string;
  /** Optional: a customer can be added by name alone. Without one they get
   * no storefront login invite. */
  email?: string;
  /** Printed on invoices and quotes; defaults to the contact's name, else the email. */
  displayName?: string;
  companyName?: string;
  taxId?: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  marketingOptIn?: boolean;
  /**
   * Written with the customer, in the same transaction, when the merchant
   * has one to hand. Optional because most customers are added from an
   * email alone — a walk-in about to be delivered to is the case that
   * needs it, and making them save twice for that is the thing this
   * avoids.
   */
  address?: CreateCustomerAddressInput;
};
