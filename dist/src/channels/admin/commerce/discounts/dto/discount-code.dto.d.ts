export declare class CreateDiscountCodeDto {
    storeId: string;
    code: string;
    description?: string;
    type: 'percentage' | 'fixed' | 'free_shipping';
    value?: number;
    currency?: string;
    minimumPurchaseAmount?: number;
    maxDiscountAmount?: number;
    usageLimitTotal?: number;
    usageLimitPerCustomer?: number;
    eligibility?: 'all' | 'first_time_customer';
    startsAt?: string;
    endsAt?: string;
    isActive?: boolean;
}
export declare class UpdateDiscountCodeDto {
    code?: string;
    description?: string;
    type?: 'percentage' | 'fixed' | 'free_shipping';
    value?: number;
    currency?: string;
    minimumPurchaseAmount?: number;
    maxDiscountAmount?: number;
    usageLimitTotal?: number;
    usageLimitPerCustomer?: number;
    eligibility?: 'all' | 'first_time_customer';
    startsAt?: string;
    endsAt?: string;
    isActive?: boolean;
}
export declare class ListDiscountCodesDto {
    storeId: string;
    status?: 'active' | 'inactive';
    search?: string;
}
export declare class StoreScopedQueryDto {
    storeId: string;
}
