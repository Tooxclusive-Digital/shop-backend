export type DiscountCodeType = 'percentage' | 'fixed' | 'free_shipping';
export type DiscountEligibility = 'all' | 'first_time_customer';

export type CreateDiscountCodeInput = {
  code: string;
  description?: string;
  type: DiscountCodeType;
  value?: number;
  currency?: string;
  minimumPurchaseAmount?: number;
  maxDiscountAmount?: number;
  usageLimitTotal?: number;
  usageLimitPerCustomer?: number;
  eligibility?: DiscountEligibility;
  startsAt?: string;
  endsAt?: string;
  isActive?: boolean;
};

export type UpdateDiscountCodeInput = Partial<CreateDiscountCodeInput>;
