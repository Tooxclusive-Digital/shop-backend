import { db } from "../../../infrastructure/drizzle/types/drizzle";
export declare class SubscriptionPlansService {
    private readonly db;
    private readonly logger;
    constructor(db: db);
    getAll(): Promise<{
        id: string;
        createdAt: Date;
        updatedAt: Date;
        name: string;
        description: string | null;
        monthlyPriceNGN: number;
        annualPriceNGN: number;
        monthlyCredits: number;
        features: import("src/infrastructure/drizzle/schema").PlanFeatures;
        paystackMonthlyPlanCode: string | null;
        paystackAnnualPlanCode: string | null;
        isActive: boolean;
        sortOrder: number;
    }[]>;
    getById(id: string): Promise<{
        id: string;
        createdAt: Date;
        updatedAt: Date;
        name: string;
        description: string | null;
        monthlyPriceNGN: number;
        annualPriceNGN: number;
        monthlyCredits: number;
        features: import("src/infrastructure/drizzle/schema").PlanFeatures;
        paystackMonthlyPlanCode: string | null;
        paystackAnnualPlanCode: string | null;
        isActive: boolean;
        sortOrder: number;
    }>;
    getByName(name: string): Promise<{
        id: string;
        createdAt: Date;
        updatedAt: Date;
        name: string;
        description: string | null;
        monthlyPriceNGN: number;
        annualPriceNGN: number;
        monthlyCredits: number;
        features: import("src/infrastructure/drizzle/schema").PlanFeatures;
        paystackMonthlyPlanCode: string | null;
        paystackAnnualPlanCode: string | null;
        isActive: boolean;
        sortOrder: number;
    }>;
    getFreePlan(): Promise<{
        id: string;
        createdAt: Date;
        updatedAt: Date;
        name: string;
        description: string | null;
        monthlyPriceNGN: number;
        annualPriceNGN: number;
        monthlyCredits: number;
        features: import("src/infrastructure/drizzle/schema").PlanFeatures;
        paystackMonthlyPlanCode: string | null;
        paystackAnnualPlanCode: string | null;
        isActive: boolean;
        sortOrder: number;
    }>;
}
