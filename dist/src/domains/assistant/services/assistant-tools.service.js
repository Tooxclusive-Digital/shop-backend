"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AssistantToolsService = exports.ASSISTANT_TOOL_SCHEMAS = void 0;
const common_1 = require("@nestjs/common");
const resolve_preset_1 = require("../../../common/utils/resolve-preset");
const dashboard_commerce_analytics_service_1 = require("../../analytics/services/dashboard-commerce-analytics.service");
const dashboard_extended_analytics_service_1 = require("../../analytics/services/dashboard-extended-analytics.service");
const inventory_stock_service_1 = require("../../commerce/inventory/services/inventory-stock.service");
const inventory_transfers_service_1 = require("../../commerce/inventory/services/inventory-transfers.service");
const billing_summary_service_1 = require("../../subscriptions/services/billing-summary.service");
const invoice_service_1 = require("../../billing/invoice/invoice.service");
const abandoned_cart_service_1 = require("../../commerce/cart/services/abandoned-cart.service");
const loyalty_service_1 = require("../../loyalty/loyalty.service");
const campaigns_service_1 = require("../../campaigns/services/campaigns.service");
const RANGE_PRESETS = [
    'today',
    'yesterday',
    '7d',
    '30d',
    '90d',
    '365d',
    'last_week',
    'last_month',
    '12m',
];
exports.ASSISTANT_TOOL_SCHEMAS = [
    {
        type: 'function',
        function: {
            name: 'get_store_overview',
            description: 'Get a general SUMMARY of the store\'s recent performance: gross sales totals, order counts, top-selling products. Use this for broad questions like "how\'s my store doing". Do NOT use this for questions asking to list or describe specific individual orders — use get_recent_orders for those instead.',
            parameters: {
                type: 'object',
                properties: {
                    range: {
                        type: 'string',
                        enum: RANGE_PRESETS,
                        description: 'Time range for the overview. Use "7d" for "this week", "30d" or "last_month" for "this month".',
                    },
                },
                required: ['range'],
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'get_recent_orders',
            description: 'List recent individual orders with their order number, status, total, and date. Use this for any question asking to list, show, or describe specific orders — e.g. "give me a list of my last 3 orders", "what was my last order", "show me pending orders". Always use this tool (not get_store_overview) when the merchant wants to see actual order-by-order detail rather than a summary.',
            parameters: {
                type: 'object',
                properties: {
                    range: {
                        type: 'string',
                        enum: RANGE_PRESETS,
                        description: 'Time range to search within. Use a wide range like "90d" if unsure, so recent orders aren\'t missed.',
                    },
                    limit: {
                        type: 'number',
                        description: 'How many orders to return. Default 10. Use the number the merchant asked for (e.g. "last 3 orders" → 3).',
                    },
                },
                required: ['range'],
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'get_sales_summary',
            description: 'Get order counts (total, fulfilled, on-hold) and gross sales for a specific time range, compared to the previous equivalent period. Use for questions like "how many orders this week" or "how much revenue did I make this month".',
            parameters: {
                type: 'object',
                properties: {
                    range: {
                        type: 'string',
                        enum: RANGE_PRESETS,
                        description: 'Time range to summarize.',
                    },
                },
                required: ['range'],
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'get_low_stock_items',
            description: 'List product variants that are at or below their safety stock threshold at the store\'s default warehouse. Use for questions like "which products are low on stock" or "what do I need to restock".',
            parameters: {
                type: 'object',
                properties: {},
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'get_billing_summary',
            description: 'Get details about the MERCHANT\'S OWN platform subscription and credits: current plan (including its credit allotment), pending/past credit topup requests, and subscription invoices (what this store owes the platform for using it). This is NOT about customer payments for orders — use get_recent_payments for those instead. Use this for questions like "what plan am I on", "how many credits do I have", "do I have pending credit topups", or "do I owe the platform anything".',
            parameters: {
                type: 'object',
                properties: {},
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'get_recent_payments',
            description: 'List the most recent CUSTOMER PAYMENTS actually received (from customers paying for orders — e.g. card, bank transfer, POS, cash). Each result is a payment record: identify each one by its "orderNumber" (the order it paid for — this is what merchants recognize), then show method, amount, status, and date. Do NOT lead with "invoiceNumber" or the payment\'s own "id"/"reference" — those are internal identifiers, not what the merchant recognizes. Use for questions like "have I been paid recently", "show me recent payments", or "what were my last payments".',
            parameters: {
                type: 'object',
                properties: {
                    range: {
                        type: 'string',
                        enum: RANGE_PRESETS,
                        description: 'Time range to look for payments within.',
                    },
                },
                required: ['range'],
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'get_invoice_status_summary',
            description: 'Get a full breakdown of customer-facing sales invoices by status — draft, issued, partially_paid, paid, void — each with a count and outstanding balance, plus a ready-made "unpaid" rollup (issued + partially_paid combined). Use for ANY question about invoice counts or amounts by status, e.g. "how many invoices are unpaid", "how many invoices are paid", "how many draft invoices do I have", "how much do customers owe me". This is about customer-facing sales invoices, NOT the merchant\'s own platform subscription billing — use get_billing_summary for that instead.',
            parameters: {
                type: 'object',
                properties: {},
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'get_fulfillment_stats',
            description: 'Get average order fulfillment time and on-time shipping rate for a time range, compared to the previous period. Use for questions like "am I shipping orders on time" or "how fast am I fulfilling orders".',
            parameters: {
                type: 'object',
                properties: {
                    range: {
                        type: 'string',
                        enum: RANGE_PRESETS,
                        description: 'Time range to summarize.',
                    },
                },
                required: ['range'],
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'get_new_vs_returning_customers',
            description: 'Get a breakdown of new vs returning customers (counts and revenue from each) over a time range. Use for questions like "how many new customers did I get this month" or "are most of my sales from repeat customers".',
            parameters: {
                type: 'object',
                properties: {
                    range: {
                        type: 'string',
                        enum: RANGE_PRESETS,
                        description: 'Time range to summarize.',
                    },
                },
                required: ['range'],
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'get_orders_by_channel',
            description: 'Get a breakdown of fulfilled orders by sales channel (e.g. online, POS, WhatsApp, Instagram) for a time range, with order counts and revenue per channel. Use for questions like "where are my orders coming from" or "how many orders came from Instagram".',
            parameters: {
                type: 'object',
                properties: {
                    range: {
                        type: 'string',
                        enum: RANGE_PRESETS,
                        description: 'Time range to summarize.',
                    },
                },
                required: ['range'],
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'get_abandoned_carts',
            description: 'List recent abandoned carts (carts with items that were never checked out) — customer email, cart total, item count, and when it was abandoned. Use for questions like "how many abandoned carts do I have" or "show me recent abandoned carts".',
            parameters: {
                type: 'object',
                properties: {
                    limit: {
                        type: 'number',
                        description: 'How many abandoned carts to return. Default 10.',
                    },
                },
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'get_loyalty_summary',
            description: 'Get the store\'s loyalty/rewards program status (whether it\'s enabled and its point value settings) plus the top customers by loyalty points. Use for questions like "is my loyalty program active", "how does my loyalty program work", or "who are my top loyalty customers".',
            parameters: {
                type: 'object',
                properties: {},
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'get_inventory_transfers',
            description: 'List recent stock transfer requests between inventory locations, with their status (e.g. pending, in_transit, completed). Use for questions like "any pending stock transfers" or "what transfers are in progress".',
            parameters: {
                type: 'object',
                properties: {},
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'get_campaign_performance',
            description: 'List recent marketing email campaigns with their status and performance stats: how many were sent, opened, clicked, and unsubscribes. Use for questions like "how are my campaigns performing", "how many people opened my last campaign", or "what campaigns have I sent".',
            parameters: {
                type: 'object',
                properties: {
                    limit: {
                        type: 'number',
                        description: 'How many campaigns to return. Default 10.',
                    },
                },
            },
        },
    },
];
let AssistantToolsService = class AssistantToolsService {
    constructor(commerceAnalytics, extendedAnalytics, inventoryStock, inventoryTransfers, billingSummary, invoiceService, abandonedCart, loyalty, campaigns) {
        this.commerceAnalytics = commerceAnalytics;
        this.extendedAnalytics = extendedAnalytics;
        this.inventoryStock = inventoryStock;
        this.inventoryTransfers = inventoryTransfers;
        this.billingSummary = billingSummary;
        this.invoiceService = invoiceService;
        this.abandonedCart = abandonedCart;
        this.loyalty = loyalty;
        this.campaigns = campaigns;
    }
    toRange(range) {
        const preset = RANGE_PRESETS.includes(range)
            ? range
            : '7d';
        const { from, to } = (0, resolve_preset_1.resolvePreset)(preset);
        return { from, to };
    }
    renameKey(obj, from, to) {
        if (!(from in obj))
            return obj;
        const { [from]: value, ...rest } = obj;
        return { ...rest, [to]: value };
    }
    divideAndRenameKey(obj, from, to) {
        if (!(from in obj))
            return obj;
        const { [from]: value, ...rest } = obj;
        return {
            ...rest,
            [to]: typeof value === 'number' ? value / 100 : value,
        };
    }
    fixOrderAmountFields(row) {
        if (row == null)
            return row;
        let out = row;
        out = this.renameKey(out, 'totalMinor', 'total');
        out = this.renameKey(out, 'totalSalesMinor', 'totalSales');
        out = this.renameKey(out, 'revenueMinor', 'revenue');
        const itemsPreview = out.itemsPreview;
        if (Array.isArray(itemsPreview)) {
            out = {
                ...out,
                itemsPreview: itemsPreview.map((item) => {
                    const { imageUrl: _imageUrl, ...rest } = item;
                    return rest;
                }),
            };
        }
        return out;
    }
    fixGrossSalesCard(row) {
        if (row == null)
            return row;
        let out = this.divideAndRenameKey(row, 'grossSalesMinor', 'grossSales');
        const deltas = out.deltas;
        if (deltas && 'grossSalesMinor' in deltas) {
            const delta = deltas.grossSalesMinor;
            const fixedDelta = {
                ...delta,
                current: typeof delta.current === 'number'
                    ? delta.current / 100
                    : delta.current,
                previous: typeof delta.previous === 'number'
                    ? delta.previous / 100
                    : delta.previous,
                change: typeof delta.change === 'number' ? delta.change / 100 : delta.change,
            };
            const restDeltas = { ...deltas };
            delete restDeltas.grossSalesMinor;
            out = { ...out, deltas: { ...restDeltas, grossSales: fixedDelta } };
        }
        return out;
    }
    normalizePayment(payment) {
        if (payment == null)
            return payment;
        const { amountMinor, ...rest } = payment;
        return {
            ...rest,
            amount: typeof amountMinor === 'number' ? amountMinor / 100 : amountMinor,
        };
    }
    async runTool(name, args, scope) {
        switch (name) {
            case 'get_store_overview': {
                const { from, to } = this.toRange(args.range);
                const overview = await this.commerceAnalytics.overview({
                    companyId: scope.companyId,
                    storeId: scope.storeId,
                    from,
                    to,
                });
                return {
                    ...overview,
                    grossCards: this.fixGrossSalesCard(overview.grossCards),
                    recentOrders: overview.recentOrders?.map((o) => this.fixOrderAmountFields(o)),
                    latestPayments: overview.latestPayments?.map((p) => this.normalizePayment(p)),
                    topProducts: overview.topProducts?.map((p) => this.fixOrderAmountFields(p)),
                };
            }
            case 'get_recent_orders': {
                const { from, to } = this.toRange(args.range);
                const limit = typeof args.limit === 'number' && args.limit > 0
                    ? Math.min(args.limit, 50)
                    : 10;
                const orders = await this.commerceAnalytics.recentOrders({
                    companyId: scope.companyId,
                    storeId: scope.storeId,
                    from,
                    to,
                    limit,
                });
                return orders.map((o) => this.fixOrderAmountFields(o));
            }
            case 'get_sales_summary': {
                const { from, to } = this.toRange(args.range);
                const cards = await this.commerceAnalytics.grossSalesCards({
                    companyId: scope.companyId,
                    storeId: scope.storeId,
                    from,
                    to,
                });
                return this.fixGrossSalesCard(cards);
            }
            case 'get_low_stock_items': {
                return this.inventoryStock.getLowStockItems(scope.companyId, scope.storeId);
            }
            case 'get_billing_summary': {
                return this.billingSummary.get(scope.companyId);
            }
            case 'get_recent_payments': {
                const { from, to } = this.toRange(args.range);
                const payments = await this.commerceAnalytics.latestPayments({
                    companyId: scope.companyId,
                    storeId: scope.storeId,
                    from,
                    to,
                });
                return payments.map((p) => this.normalizePayment(p));
            }
            case 'get_invoice_status_summary': {
                const summary = await this.invoiceService.getInvoiceStatusSummary(scope.companyId, { storeId: scope.storeId });
                const fixEntry = (entry) => this.divideAndRenameKey(entry, 'outstandingBalanceMinor', 'outstandingBalance');
                const byStatus = {};
                for (const [status, entry] of Object.entries(summary.byStatus)) {
                    byStatus[status] = fixEntry(entry);
                }
                return {
                    byStatus,
                    unpaid: fixEntry(summary.unpaid),
                };
            }
            case 'get_fulfillment_stats': {
                const { from, to } = this.toRange(args.range);
                return this.extendedAnalytics.fulfillmentStats({
                    companyId: scope.companyId,
                    storeId: scope.storeId,
                    from,
                    to,
                });
            }
            case 'get_new_vs_returning_customers': {
                const { from, to } = this.toRange(args.range);
                const rows = await this.extendedAnalytics.newVsReturning({
                    companyId: scope.companyId,
                    storeId: scope.storeId,
                    from,
                    to,
                });
                return rows.map((row) => {
                    let out = this.divideAndRenameKey(row, 'newRevenue', 'newRevenue');
                    out = this.divideAndRenameKey(out, 'returningRevenue', 'returningRevenue');
                    return out;
                });
            }
            case 'get_orders_by_channel': {
                const { from, to } = this.toRange(args.range);
                const rows = await this.commerceAnalytics.ordersByChannelPie({
                    companyId: scope.companyId,
                    storeId: scope.storeId,
                    from,
                    to,
                });
                return rows.map((row) => this.divideAndRenameKey(row, 'revenueMinor', 'revenue'));
            }
            case 'get_abandoned_carts': {
                const limit = typeof args.limit === 'number' && args.limit > 0
                    ? Math.min(args.limit, 50)
                    : 10;
                const carts = await this.abandonedCart.listAbandonedCarts(scope.companyId, { limit, offset: 0, storeId: scope.storeId });
                return carts;
            }
            case 'get_loyalty_summary': {
                const [settings, topCustomers] = await Promise.all([
                    this.loyalty.getSettings(scope.companyId),
                    this.loyalty.getTopCustomers(scope.companyId, 10),
                ]);
                return { settings, topCustomers };
            }
            case 'get_inventory_transfers': {
                return this.inventoryTransfers.listTransfers(scope.companyId, scope.storeId);
            }
            case 'get_campaign_performance': {
                const limit = typeof args.limit === 'number' && args.limit > 0
                    ? Math.min(args.limit, 50)
                    : 10;
                const { rows } = await this.campaigns.list(scope.companyId, {
                    storeId: scope.storeId,
                    limit,
                });
                return rows;
            }
            default:
                return { error: `Unknown tool: ${name}` };
        }
    }
};
exports.AssistantToolsService = AssistantToolsService;
exports.AssistantToolsService = AssistantToolsService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [dashboard_commerce_analytics_service_1.DashboardCommerceAnalyticsService,
        dashboard_extended_analytics_service_1.DashboardExtendedAnalyticsService,
        inventory_stock_service_1.InventoryStockService,
        inventory_transfers_service_1.InventoryTransfersService,
        billing_summary_service_1.BillingSummaryService,
        invoice_service_1.InvoiceService,
        abandoned_cart_service_1.AbandonedCartService,
        loyalty_service_1.LoyaltyService,
        campaigns_service_1.CampaignService])
], AssistantToolsService);
//# sourceMappingURL=assistant-tools.service.js.map