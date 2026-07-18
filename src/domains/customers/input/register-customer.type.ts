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
  email: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  marketingOptIn?: boolean;
};
