import { ConfigService } from '@nestjs/config';
import { db } from "../../../../infrastructure/drizzle/types/drizzle";
import { AbandonedCartNotificationService } from "../../../notification/services/abandoned-cart-notification.service";
import { CacheService } from "../../../../infrastructure/cache/cache.service";
import { CreditService } from "../../../credits/credits.service";
export declare class AbandonedCartService {
    private readonly db;
    private readonly notifications;
    private readonly config;
    private readonly cache;
    private readonly credits;
    private readonly logger;
    constructor(db: db, notifications: AbandonedCartNotificationService, config: ConfigService, cache: CacheService, credits: CreditService);
    markAndNotifyAbandoned(): Promise<void>;
    listAbandonedCarts(companyId: string, opts: {
        limit: number;
        offset: number;
        storeId?: string | null;
    }): Promise<({
        id: any;
        storeId: any;
        storeName: string | null;
        customerId: any;
        customerEmail: string | null;
        customerFirstName: string | null;
        customerLastName: string | null;
        currency: any;
        total: any;
        abandonedAt: any;
        recoverySentAt: any;
        itemCount: any;
    } | {
        id: any;
        storeId: any;
        storeName: string | null;
        customerId: any;
        customerEmail: string | null;
        customerFirstName: string | null;
        customerLastName: string | null;
        currency: any;
        total: any;
        abandonedAt: any;
        recoverySentAt: any;
        itemCount: any;
    })[]>;
    getAbandonedCart(companyId: string, cartId: string): Promise<{
        items: {
            id: string;
            name: string;
            sku: string | null;
            quantity: number;
            unitPrice: string;
            lineTotal: string;
        }[];
        id: any;
        storeId: any;
        storeName: string | null;
        customerId: any;
        customerEmail: string | null;
        customerFirstName: string | null;
        customerLastName: string | null;
        currency: any;
        total: any;
        subtotal: any;
        abandonedAt: any;
        recoverySentAt: any;
        recoveryTokenExpiresAt: any;
    } | {
        items: {
            id: string;
            name: string;
            sku: string | null;
            quantity: number;
            unitPrice: string;
            lineTotal: string;
        }[];
        id: any;
        storeId: any;
        storeName: string | null;
        customerId: any;
        customerEmail: string | null;
        customerFirstName: string | null;
        customerLastName: string | null;
        currency: any;
        total: any;
        subtotal: any;
        abandonedAt: any;
        recoverySentAt: any;
        recoveryTokenExpiresAt: any;
    }>;
    sendRecovery(companyId: string, cartId: string): Promise<{
        sent: boolean;
    }>;
    recoverByToken(token: string): Promise<{
        cartId: any;
        guestToken: any;
        customerId: any;
        storeId: any;
        items: {
            id: string;
            companyId: string;
            cartId: string;
            productId: string;
            variantId: string | null;
            sku: string | null;
            name: string;
            quantity: number;
            unitPrice: string;
            lineSubtotal: string;
            lineDiscountTotal: string;
            lineTaxTotal: string;
            lineTotal: string;
            attributes: Record<string, any> | null;
            metadata: Record<string, any> | null;
            createdAt: Date;
            updatedAt: Date;
        }[];
    }>;
    private sendRecoveryEmailForCart;
}
