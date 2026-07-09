import { BaseController } from "../../../infrastructure/interceptor/base.controller";
import { User } from '../common/types/user.type';
import { LoyaltyService } from "../../../domains/loyalty/loyalty.service";
import { AdjustPointsDto, GetLedgerDto, RedeemPointsDto, UpsertLoyaltySettingsDto } from './dto/loyalty.dto';
export declare class LoyaltyController extends BaseController {
    private readonly loyalty;
    constructor(loyalty: LoyaltyService);
    getSettings(user: User): Promise<{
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
    upsertSettings(user: User, dto: UpsertLoyaltySettingsDto): Promise<any>;
    topCustomers(user: User): Promise<{
        customerId: string;
        points: number;
        lifetimeEarned: number;
        firstName: string | null;
        lastName: string | null;
        email: string | null;
    }[]>;
    getBalance(user: User, customerId: string): Promise<{
        points: number;
        lifetimeEarned: number;
        valueMinor: number;
        valueMajor: number;
    }>;
    getLedger(user: User, customerId: string, dto: GetLedgerDto): Promise<{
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
    adjustPoints(user: User, customerId: string, dto: AdjustPointsDto): Promise<void>;
    redeemPoints(user: User, dto: RedeemPointsDto): Promise<{
        pointsRedeemed: number;
        discountMinor: number;
    }>;
}
