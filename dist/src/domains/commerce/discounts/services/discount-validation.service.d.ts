import { db } from "../../../../infrastructure/drizzle/types/drizzle";
export type DiscountValidationContext = {
    cartId: string;
    subtotal: number;
    customerId?: string | null;
    guestToken?: string | null;
};
export type DiscountValidationResult = {
    valid: true;
    discountCodeId: string;
    discountAmount: number;
    type: 'percentage' | 'fixed' | 'free_shipping';
} | {
    valid: false;
    reason: string;
};
export declare class DiscountValidationService {
    private readonly db;
    constructor(db: db);
    validate(companyId: string, storeId: string, rawCode: string, ctx: DiscountValidationContext): Promise<DiscountValidationResult>;
    revalidateById(companyId: string, storeId: string, discountCodeId: string, ctx: DiscountValidationContext): Promise<DiscountValidationResult>;
    private validateDiscountRow;
    private computeDiscountAmount;
    reserveRedemption(companyId: string, storeId: string, discountCodeId: string, ctx: {
        cartId: string;
        customerId?: string | null;
        guestToken?: string | null;
        discountAmount: number;
    }): Promise<void>;
    releaseRedemption(cartId: string): Promise<void>;
    confirmRedemption(cartId: string, orderId: string, checkoutId?: string | null): Promise<void>;
}
