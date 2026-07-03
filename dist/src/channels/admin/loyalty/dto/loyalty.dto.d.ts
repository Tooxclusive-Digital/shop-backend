export declare class UpsertLoyaltySettingsDto {
    enabled?: boolean;
    earnRate?: number;
    earnAmount?: number;
    pointValueMinor?: number;
    minRedemptionPoints?: number;
}
export declare class RedeemPointsDto {
    customerId: string;
    orderId: string;
    points: number;
}
export declare class AdjustPointsDto {
    delta: number;
    note: string;
}
export declare class GetLedgerDto {
    limit?: number;
    offset?: number;
}
