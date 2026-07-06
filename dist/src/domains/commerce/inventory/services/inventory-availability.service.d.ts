import { db } from "../../../../infrastructure/drizzle/types/drizzle";
export declare class InventoryAvailabilityService {
    private readonly db;
    constructor(db: db);
    assertAvailable(companyId: string, locationId: string, variantId: string, requiredQty: number): Promise<void>;
    private assertBundleAvailable;
    getWarehouseLocationId(companyId: string, storeId: string): Promise<string>;
    expandBundleItems(companyId: string, items: {
        variantId: string;
        quantity: number;
    }[]): Promise<{
        variantId: string;
        quantity: number;
    }[]>;
    resolveBestOrigin(companyId: string, items: {
        variantId: string;
        quantity: number;
    }[]): Promise<string | null>;
}
