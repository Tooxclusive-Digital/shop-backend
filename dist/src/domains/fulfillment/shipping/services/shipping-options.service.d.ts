import { db } from "../../../../infrastructure/drizzle/types/drizzle";
import { CacheService } from "../../../../infrastructure/cache/cache.service";
import { CompanySettingsService } from "../../../company-settings/company-settings.service";
export interface CreateShippingOptionDto {
    storeId: string;
    name: string;
    states?: string[];
    price?: string | number;
    isActive?: boolean;
    sortOrder?: number;
}
export type UpdateShippingOptionDto = Partial<Omit<CreateShippingOptionDto, 'storeId'>>;
export declare class ShippingOptionsService {
    private readonly db;
    private readonly cache;
    private readonly companySettings;
    constructor(db: db, cache: CacheService, companySettings: CompanySettingsService);
    list(companyId: string, storeId: string): Promise<{
        id: string;
        companyId: string;
        storeId: string;
        name: string;
        states: string[];
        price: string;
        isActive: boolean;
        sortOrder: number;
        createdAt: Date;
        updatedAt: Date;
    }[]>;
    listForState(companyId: string, storeId: string, state?: string): Promise<{
        id: string;
        companyId: string;
        storeId: string;
        name: string;
        states: string[];
        price: string;
        isActive: boolean;
        sortOrder: number;
        createdAt: Date;
        updatedAt: Date;
    }[]>;
    getById(id: string, companyId: string): Promise<{
        id: string;
        companyId: string;
        storeId: string;
        name: string;
        states: string[];
        price: string;
        isActive: boolean;
        sortOrder: number;
        createdAt: Date;
        updatedAt: Date;
    }>;
    create(companyId: string, storeId: string, dto: CreateShippingOptionDto): Promise<{
        id: string;
        name: string;
        isActive: boolean;
        createdAt: Date;
        updatedAt: Date;
        companyId: string;
        storeId: string;
        sortOrder: number;
        price: string;
        states: string[];
    }>;
    update(id: string, companyId: string, dto: UpdateShippingOptionDto): Promise<{
        id: string;
        companyId: string;
        storeId: string;
        name: string;
        states: string[];
        price: string;
        isActive: boolean;
        sortOrder: number;
        createdAt: Date;
        updatedAt: Date;
    }>;
    remove(id: string, companyId: string): Promise<{
        ok: boolean;
    }>;
    toggle(id: string, companyId: string): Promise<{
        id: string;
        companyId: string;
        storeId: string;
        name: string;
        states: string[];
        price: string;
        isActive: boolean;
        sortOrder: number;
        createdAt: Date;
        updatedAt: Date;
    }>;
}
