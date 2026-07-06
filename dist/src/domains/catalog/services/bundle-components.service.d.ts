import { db } from "../../../infrastructure/drizzle/types/drizzle";
import { AuditService } from "../../audit/audit.service";
import { User } from "../../../channels/admin/common/types/user.type";
export type BundleComponentInput = {
    componentProductId: string;
    quantity: number;
};
export declare class BundleComponentsService {
    private readonly db;
    private readonly auditService;
    constructor(db: db, auditService: AuditService);
    private assertIsBundleProduct;
    getBundleComponents(companyId: string, bundleProductId: string): Promise<{
        components: ({
            id: string;
            componentProductId: string;
            quantity: number;
            sortOrder: number;
            productName: any;
            productSlug: any;
            imageUrl: any;
        } | {
            id: string;
            componentProductId: string;
            quantity: number;
            sortOrder: number;
            productName: any;
            productSlug: any;
            imageUrl: any;
        } | {
            id: string;
            componentProductId: string;
            quantity: number;
            sortOrder: number;
            productName: any;
            productSlug: any;
            imageUrl: any;
        } | {
            id: string;
            componentProductId: string;
            quantity: number;
            sortOrder: number;
            productName: any;
            productSlug: any;
            imageUrl: any;
        })[];
        discountPercent: number;
    }>;
    setBundleComponents(companyId: string, bundleProductId: string, items: BundleComponentInput[], discountPercent: number, user?: User, ip?: string): Promise<{
        components: ({
            id: string;
            componentProductId: string;
            quantity: number;
            sortOrder: number;
            productName: any;
            productSlug: any;
            imageUrl: any;
        } | {
            id: string;
            componentProductId: string;
            quantity: number;
            sortOrder: number;
            productName: any;
            productSlug: any;
            imageUrl: any;
        } | {
            id: string;
            componentProductId: string;
            quantity: number;
            sortOrder: number;
            productName: any;
            productSlug: any;
            imageUrl: any;
        } | {
            id: string;
            componentProductId: string;
            quantity: number;
            sortOrder: number;
            productName: any;
            productSlug: any;
            imageUrl: any;
        })[];
        discountPercent: number;
    }>;
}
