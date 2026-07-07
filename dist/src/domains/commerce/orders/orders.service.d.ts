import { db } from "../../../infrastructure/drizzle/types/drizzle";
import { CacheService } from "../../../infrastructure/cache/cache.service";
import { User } from "../../../channels/admin/common/types/user.type";
import { ListOrdersDto } from './dto/list-orders.dto';
import { InventoryStockService } from '../inventory/services/inventory-stock.service';
import { ZohoBooksService } from "../../integration/zoho/zoho-books.service";
import { NotificationsService } from "../../notification/services/notifications.service";
import { PaymentService } from "../../billing/payment/services/payment.service";
import { LoyaltyService } from "../../loyalty/loyalty.service";
export declare class OrdersService {
    private readonly db;
    private readonly cache;
    private readonly stock;
    private readonly zohoBooks;
    private readonly notifications;
    private readonly paymentService;
    private readonly loyalty;
    constructor(db: db, cache: CacheService, stock: InventoryStockService, zohoBooks: ZohoBooksService, notifications: NotificationsService, paymentService: PaymentService, loyalty: LoyaltyService);
    getOrder(companyId: string, orderId: string): Promise<{
        items: {
            imageUrl: any;
            id: string;
            companyId: string;
            orderId: string;
            productId: string | null;
            variantId: string | null;
            sku: string | null;
            name: string;
            quantity: number;
            unitPrice: string;
            lineTotal: string;
            unitPriceMinor: number;
            lineTotalMinor: number;
            attributes: unknown;
            metadata: unknown;
            createdAt: Date | null;
        }[];
        events: {
            id: string;
            companyId: string;
            orderId: string;
            type: string;
            fromStatus: string | null;
            toStatus: string | null;
            actorUserId: string | null;
            ipAddress: string | null;
            message: string | null;
            meta: unknown;
            createdAt: Date;
        }[];
    }>;
    getOrderStorefront(companyId: string, storeId: string, orderId: string): Promise<{
        items: {
            imageUrl: any;
            id: string;
            companyId: string;
            orderId: string;
            productId: string | null;
            variantId: string | null;
            sku: string | null;
            name: string;
            quantity: number;
            unitPrice: string;
            lineTotal: string;
            unitPriceMinor: number;
            lineTotalMinor: number;
            attributes: unknown;
            metadata: unknown;
            createdAt: Date | null;
        }[];
        events: {
            id: string;
            companyId: string;
            orderId: string;
            type: string;
            fromStatus: string | null;
            toStatus: string | null;
            actorUserId: string | null;
            ipAddress: string | null;
            message: string | null;
            meta: unknown;
            createdAt: Date;
        }[];
        payment: {
            evidenceCount: number;
            lastEvidenceUrl: string | null;
            id: string;
            method: "bank_transfer" | "pos" | "cash" | "manual" | "gateway";
            status: "pending" | "succeeded" | "reversed";
            provider: string | null;
            amountMinor: number;
            currency: string;
            createdAt: Date;
        } | null;
    }>;
    listOrders(companyId: string, q: ListOrdersDto): Promise<{
        rows: {
            itemCount: number;
            firstItemName: string | null;
            firstItemImageUrl: string | null;
        }[];
        count: number;
        limit: number;
        offset: number;
    }>;
    markPaid(companyId: string, orderId: string, user?: User, ip?: string): Promise<{
        [x: string]: any;
    }>;
    recordPayment(companyId: string, orderId: string, dto: {
        amount: number;
        method: 'bank_transfer' | 'cash' | 'card_manual' | 'other' | 'gateway';
        reference?: string | null;
        note?: string | null;
    }, userId: string): Promise<{
        invoice: {
            id: string;
            companyId: string;
            storeId: string | null;
            orderId: string | null;
            quoteRequestId: string | null;
            type: "invoice" | "credit_note";
            status: "draft" | "issued" | "partially_paid" | "paid" | "void";
            customerId: string | null;
            billingAddressId: string | null;
            shippingAddressId: string | null;
            customerSnapshot: unknown;
            supplierSnapshot: unknown;
            seriesId: string | null;
            sequenceNumber: number | null;
            number: string | null;
            issuedAt: Date | null;
            dueAt: Date | null;
            currency: string;
            exchangeRate: string | null;
            subtotalMinor: number;
            discountMinor: number;
            shippingMinor: number;
            taxMinor: number;
            adjustmentMinor: number;
            roundingMinor: number;
            totalMinor: number;
            paidMinor: number;
            balanceMinor: number;
            lockedAt: Date | null;
            voidedAt: Date | null;
            voidReason: string | null;
            meta: unknown;
            zohoOrganizationId: string | null;
            zohoContactId: string | null;
            zohoEstimateId: string | null;
            zohoEstimateNumber: string | null;
            zohoEstimateStatus: string | null;
            zohoInvoiceId: string | null;
            zohoInvoiceNumber: string | null;
            zohoInvoiceStatus: string | null;
            zohoSyncedAt: Date | null;
            zohoSyncError: string | null;
            zohoSentAt: Date | null;
            createdAt: Date;
            updatedAt: Date;
        };
        paymentId: string;
        receipt: any;
        receiptId: any;
        appliedMinor: number;
        evidence: any;
    } | {
        paymentId: string;
        amountMinor: number;
        fullyPaid: boolean;
        remainingMinor: number;
    }>;
    fulfillOrder(companyId: string, orderId: string, user?: User, ip?: string): Promise<{
        [x: string]: any;
    }>;
    cancel(companyId: string, orderId: string, user?: User, ip?: string, opts?: {
        forceRefund?: boolean;
        refundNote?: string;
    }): Promise<{
        [x: string]: any;
    }>;
    convertToLayBuy(companyId: string, orderId: string, user?: User, ip?: string): Promise<{
        [x: string]: any;
    }>;
    updateCustomerAndShipping(companyId: string, orderId: string, payload: {
        customerId?: string;
        createCustomer?: {
            email: string;
            firstName?: string;
            lastName?: string;
            phone?: string;
        };
        shippingAddressId?: string;
        billingAddressId?: string | null;
        shippingRateId?: string | null;
    }, user?: User, ip?: string): Promise<{
        [x: string]: any;
    }>;
    updateShippingFee(companyId: string, orderId: string, shippingAmount: number, user?: User, ip?: string): Promise<{
        [x: string]: any;
    }>;
    private getShippingQuoteForOrder;
}
