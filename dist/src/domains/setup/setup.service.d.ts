import { db } from "../../infrastructure/drizzle/types/drizzle";
import { CacheService } from "../../infrastructure/cache/cache.service";
import { AuditService } from "../audit/audit.service";
import { User } from "../../channels/admin/common/types/user.type";
import { SetupCreateStoreAndDomainDto } from './dto/setup-store.dto';
export declare class SetupService {
    private readonly db;
    private readonly cache;
    private readonly auditService;
    constructor(db: db, cache: CacheService, auditService: AuditService);
    normalizeHost(hostRaw: string): string;
    private ensureSlugUniqueForCompany;
    private normalizeAndValidateDomains;
    private getDefaultBaseId;
    private getDefaultThemeId;
    createStoreWithDomains(companyId: string, input: SetupCreateStoreAndDomainDto, user?: User, ip?: string): Promise<{
        company: {
            id: string;
            name: string;
            plan: string;
            defaultCurrency: string;
            defaultLocale: string;
            timezone: string;
            companySize: string | null;
            industry: string | null;
            useCase: string | null;
            isActive: boolean;
        };
        store: {
            id: string;
            name: string;
            slug: string;
            defaultCurrency: string;
            defaultLocale: string;
            isActive: boolean;
            createdAt: Date;
            updatedAt: Date;
            deletedAt: Date | null;
            companyId: string;
            imageUrl: string | null;
            imageAltText: string | null;
            storeEmail: string | null;
            supportedCurrencies: string[] | null;
        };
        warehouse: {
            id: string;
            name: string;
            country: string | null;
            isActive: boolean;
            createdAt: Date;
            updatedAt: Date;
            deletedAt: Date | null;
            companyId: string;
            type: string;
            storeId: string;
            code: string | null;
            isDefault: boolean;
            addressLine1: string | null;
            addressLine2: string | null;
            city: string | null;
            region: string | null;
            postalCode: string | null;
        };
        domains: {
            id: string;
            createdAt: Date;
            updatedAt: Date;
            deletedAt: Date | null;
            storeId: string;
            domain: string;
            isPrimary: boolean;
        }[];
        draftOverride: {
            id: string;
            createdAt: Date;
            updatedAt: Date;
            companyId: string;
            storeId: string;
            theme: unknown;
            ui: unknown;
            seo: unknown;
            header: unknown;
            footer: unknown;
            pages: unknown;
            baseId: string;
            themeId: string | null;
            status: "draft" | "published";
            publishedAt: Date | null;
        };
    }>;
    markSetupCompleted(userId: string): Promise<{
        ok: boolean;
        alreadyCompleted: boolean;
    }>;
}
