import type OpenAI from 'openai';
import { DashboardCommerceAnalyticsService } from "../../analytics/services/dashboard-commerce-analytics.service";
import { DashboardExtendedAnalyticsService } from "../../analytics/services/dashboard-extended-analytics.service";
import { InventoryStockService } from "../../commerce/inventory/services/inventory-stock.service";
import { InventoryTransfersService } from "../../commerce/inventory/services/inventory-transfers.service";
import { BillingSummaryService } from "../../subscriptions/services/billing-summary.service";
import { InvoiceService } from "../../billing/invoice/invoice.service";
import { AbandonedCartService } from "../../commerce/cart/services/abandoned-cart.service";
import { LoyaltyService } from "../../loyalty/loyalty.service";
import { CampaignService } from "../../campaigns/services/campaigns.service";
import { AdminCustomersService } from "../../customers/admin-customers.service";
export type ToolScope = {
    companyId: string;
    storeId: string;
};
export declare const ASSISTANT_TOOL_SCHEMAS: OpenAI.Chat.Completions.ChatCompletionTool[];
export declare class AssistantToolsService {
    private readonly commerceAnalytics;
    private readonly extendedAnalytics;
    private readonly inventoryStock;
    private readonly inventoryTransfers;
    private readonly billingSummary;
    private readonly invoiceService;
    private readonly abandonedCart;
    private readonly loyalty;
    private readonly campaigns;
    private readonly adminCustomers;
    constructor(commerceAnalytics: DashboardCommerceAnalyticsService, extendedAnalytics: DashboardExtendedAnalyticsService, inventoryStock: InventoryStockService, inventoryTransfers: InventoryTransfersService, billingSummary: BillingSummaryService, invoiceService: InvoiceService, abandonedCart: AbandonedCartService, loyalty: LoyaltyService, campaigns: CampaignService, adminCustomers: AdminCustomersService);
    private toRange;
    private renameKey;
    private divideAndRenameKey;
    private fixOrderAmountFields;
    private fixGrossSalesCard;
    private normalizePayment;
    runTool(name: string, args: Record<string, unknown>, scope: ToolScope): Promise<unknown>;
}
