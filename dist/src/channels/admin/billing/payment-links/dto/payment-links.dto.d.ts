export declare class CreatePaymentLinkDto {
    storeId: string;
    title: string;
    description?: string;
    currency: string;
    amountMinor: number;
    maxUses?: number;
    expiresAt?: string;
}
export declare class UpdatePaymentLinkDto {
    title?: string;
    description?: string;
    status?: 'active' | 'inactive';
    maxUses?: number;
    expiresAt?: string | null;
}
