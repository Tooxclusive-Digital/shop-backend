import { db } from "../../../infrastructure/drizzle/types/drizzle";
import { InventoryAvailabilityService } from "../../commerce/inventory/services/inventory-availability.service";
export type BundleComponentSelection = {
    componentProductId: string;
    variantId: string;
};
export declare class BundleAvailabilityService {
    private readonly db;
    private readonly inventoryAvailability;
    constructor(db: db, inventoryAvailability: InventoryAvailabilityService);
    private resolveOnlineLocationId;
    getAvailability(companyId: string, bundleProductIds: string[]): Promise<Record<string, number>>;
    getAvailabilityForOne(companyId: string, bundleProductId: string): Promise<number>;
    private attachVariantStock;
    getBundleDetailBySlug(companyId: string, slug: string): Promise<{
        id: any;
        name: any;
        slug: any;
        discountPercent: number;
        priceRange: {
            min: number;
            max: number;
        };
        valueTotal: number;
        components: unknown[];
    }>;
    getBundleDetail(companyId: string, bundleProductId: string): Promise<{
        id: any;
        name: any;
        slug: any;
        discountPercent: number;
        priceRange: {
            min: number;
            max: number;
        };
        valueTotal: number;
        components: unknown[];
    }>;
    computeSelectionPrice(companyId: string, bundleProductId: string, selections: BundleComponentSelection[]): Promise<number>;
    assertSelectionAvailable(companyId: string, locationId: string, bundleProductId: string, selections: BundleComponentSelection[], bundleQty: number): Promise<void>;
    private assertSelectionsMatchComponents;
}
