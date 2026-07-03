import { db } from "../../infrastructure/drizzle/types/drizzle";
import { CacheService } from "../../infrastructure/cache/cache.service";
export declare function calcPointsToEarn(earnRate: number, earnAmount: number, orderAmountMajor: number): number;
export declare function calcRedemptionValueMinor(pointValueMinor: number, points: number): number;
export declare class LoyaltyService {
    private readonly db;
    private readonly cache;
    private readonly logger;
    constructor(db: db, cache: CacheService);
    getSettings(companyId: string): Promise<{
        id: string;
        companyId: string;
        enabled: boolean;
        earnRate: number;
        earnAmount: number;
        pointValueMinor: number;
        minRedemptionPoints: number;
        createdAt: Date | null;
        updatedAt: Date | null;
    }>;
    upsertSettings(companyId: string, dto: {
        enabled?: boolean;
        earnRate?: number;
        earnAmount?: number;
        pointValueMinor?: number;
        minRedemptionPoints?: number;
    }): Promise<any>;
    getBalance(companyId: string, customerId: string): Promise<{
        points: number;
        lifetimeEarned: number;
        valueMinor: number;
        valueMajor: number;
    }>;
    getLedger(companyId: string, customerId: string, opts?: {
        limit?: number;
        offset?: number;
    }): Promise<{
        id: string;
        companyId: string;
        customerId: string;
        points: number;
        type: "earn" | "redeem" | "adjust";
        referenceId: string | null;
        referenceType: "manual" | "order" | null;
        note: string | null;
        createdAt: Date | null;
    }[]>;
    creditForOrder(companyId: string, customerId: string | null | undefined, orderId: string, orderAmountMajor: number): Promise<void>;
    redeemPoints(companyId: string, customerId: string, orderId: string, pointsToRedeem: number): Promise<{
        pointsRedeemed: number;
        discountMinor: number;
    }>;
    adjustPoints(companyId: string, customerId: string, delta: number, note: string): Promise<void>;
    getTopCustomers(companyId: string, limit?: number): Promise<{
        customerId: string;
        points: number;
        lifetimeEarned: number;
        firstName: string | null;
        lastName: string | null;
        email: string | null;
    }[]>;
}
