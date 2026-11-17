// The records tools reach payment links, which use nanoid (ESM).
jest.mock('nanoid', () => ({ nanoid: () => 'testref1' }));

/// <reference types="jest" />
import { StoreCreditService } from 'src/domains/customers/store-credit/store-credit.service';
import { Test, TestingModule } from '@nestjs/testing';
import {
  AssistantToolsService,
  ASSISTANT_TOOL_SCHEMAS,
} from 'src/domains/assistant/services/assistant-tools.service';
import { HOW_TO_GUIDES } from 'src/domains/assistant/data/how-to-guides';
import { DashboardCommerceAnalyticsService } from 'src/domains/analytics/services/dashboard-commerce-analytics.service';
import { DashboardExtendedAnalyticsService } from 'src/domains/analytics/services/dashboard-extended-analytics.service';
import { InventoryStockService } from 'src/domains/commerce/inventory/services/inventory-stock.service';
import { InventoryTransfersService } from 'src/domains/commerce/inventory/services/inventory-transfers.service';
import { BillingSummaryService } from 'src/domains/subscriptions/services/billing-summary.service';
import { InvoiceService } from 'src/domains/billing/invoice/invoice.service';
import { AbandonedCartService } from 'src/domains/commerce/cart/services/abandoned-cart.service';
import { LoyaltyService } from 'src/domains/loyalty/loyalty.service';
import { CampaignService } from 'src/domains/campaigns/services/campaigns.service';
import { AdminCustomersService } from 'src/domains/customers/admin-customers.service';
import { ProductContentGenerationService } from 'src/domains/assistant/services/product-content-generation.service';
import { SeoGenerationService } from 'src/domains/assistant/services/seo-generation.service';
import { ProductsService } from 'src/domains/catalog/services/products.service';
import { DiscountCodesService } from 'src/domains/commerce/discounts/services/discount-codes.service';
import { ShippingOptionsService } from 'src/domains/fulfillment/shipping/services/shipping-options.service';
import { TaxService } from 'src/domains/billing/tax/tax.service';
import { AssistantBusinessService } from 'src/domains/assistant/services/assistant-business.service';
import { AssistantRecordsService } from 'src/domains/assistant/services/assistant-records.service';
import { ReportRunnerService } from 'src/domains/reports/services/report-runner.service';
import { CompanySubscriptionsService } from 'src/domains/subscriptions/services/company-subscriptions.service';

const COMPANY_ID = 'a1b2c3d4-0000-4000-8000-000000000001';
const STORE_ID = 'b2c3d4e5-0000-4000-8000-000000000002';

// A different company/store to prove tool args can never override scope.
const OTHER_COMPANY_ID = 'ffffffff-0000-4000-8000-000000000009';
const OTHER_STORE_ID = 'eeeeeeee-0000-4000-8000-000000000008';

const mockCommerceAnalytics = {
  overview: jest.fn(),
  grossSalesCards: jest.fn(),
  latestPayments: jest.fn(),
  recentOrders: jest.fn(),
  ordersByChannelPie: jest.fn(),
};

const mockExtendedAnalytics = {
  fulfillmentStats: jest.fn(),
  newVsReturning: jest.fn(),
};

const mockInventoryStock = {
  getLowStockItems: jest.fn(),
  getInventoryOverview: jest.fn(),
};

const mockBillingSummary = {
  get: jest.fn(),
};

const mockInvoiceService = {
  getInvoiceStatusSummary: jest.fn(),
  listInvoices: jest.fn(),
};

const mockInventoryTransfers = {
  listTransfers: jest.fn(),
};

const mockAbandonedCart = {
  listAbandonedCarts: jest.fn(),
};

const mockLoyalty = {
  getSettings: jest.fn(),
  getTopCustomers: jest.fn(),
};

const mockCampaigns = {
  list: jest.fn(),
};

const mockProducts = {
  listProductsAdmin: jest.fn(),
  getStatusCounts: jest.fn(),
};
const mockDiscountCodes = { list: jest.fn() };
const mockShippingOptions = { list: jest.fn() };
const mockTax = { list: jest.fn() };
const mockStoreCredit = { lookup: jest.fn() };
const mockRecords = {
  handles: jest.fn((name: string) => name === 'find_orders'),
  run: jest.fn().mockResolvedValue({ orders: [] }),
};

const mockBusiness = {
  businessProfile: jest.fn(),
  locations: jest.fn(),
  teamMembers: jest.fn(),
  locationIdByName: jest.fn(),
};
const mockReportRunner = { data: jest.fn() };
const mockSubscriptions = { getWithPlan: jest.fn() };

const mockProductContent = { generate: jest.fn() };
const mockSeoGeneration = { generate: jest.fn() };

const mockAdminCustomers = {
  getTopSpendingCustomers: jest.fn(),
};

describe('AssistantToolsService', () => {
  let service: AssistantToolsService;

  beforeEach(async () => {
    jest.resetAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AssistantToolsService,
        {
          provide: DashboardCommerceAnalyticsService,
          useValue: mockCommerceAnalytics,
        },
        {
          provide: DashboardExtendedAnalyticsService,
          useValue: mockExtendedAnalytics,
        },
        { provide: InventoryStockService, useValue: mockInventoryStock },
        {
          provide: InventoryTransfersService,
          useValue: mockInventoryTransfers,
        },
        { provide: BillingSummaryService, useValue: mockBillingSummary },
        { provide: InvoiceService, useValue: mockInvoiceService },
        { provide: AbandonedCartService, useValue: mockAbandonedCart },
        { provide: LoyaltyService, useValue: mockLoyalty },
        { provide: CampaignService, useValue: mockCampaigns },
        { provide: AdminCustomersService, useValue: mockAdminCustomers },
        {
          provide: ProductContentGenerationService,
          useValue: mockProductContent,
        },
        { provide: SeoGenerationService, useValue: mockSeoGeneration },
        { provide: ProductsService, useValue: mockProducts },
        { provide: DiscountCodesService, useValue: mockDiscountCodes },
        { provide: ShippingOptionsService, useValue: mockShippingOptions },
        { provide: TaxService, useValue: mockTax },
        { provide: StoreCreditService, useValue: mockStoreCredit },
        { provide: AssistantBusinessService, useValue: mockBusiness },
        { provide: AssistantRecordsService, useValue: mockRecords },
        { provide: ReportRunnerService, useValue: mockReportRunner },
        {
          provide: CompanySubscriptionsService,
          useValue: mockSubscriptions,
        },
      ],
    }).compile();

    service = module.get<AssistantToolsService>(AssistantToolsService);
  });

  describe('scope safety', () => {
    it('always uses the authenticated companyId/storeId, ignoring anything in the tool args', async () => {
      mockCommerceAnalytics.overview.mockResolvedValue({});

      await service.runTool(
        'get_store_overview',
        {
          range: '7d',
          companyId: OTHER_COMPANY_ID,
          storeId: OTHER_STORE_ID,
        },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      );

      expect(mockCommerceAnalytics.overview).toHaveBeenCalledWith(
        expect.objectContaining({
          companyId: COMPANY_ID,
          storeId: STORE_ID,
        }),
      );
    });

    it('scopes get_low_stock_items to the authenticated company/store', async () => {
      mockInventoryStock.getLowStockItems.mockResolvedValue([]);

      await service.runTool(
        'get_low_stock_items',
        { companyId: OTHER_COMPANY_ID, storeId: OTHER_STORE_ID },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      );

      expect(mockInventoryStock.getLowStockItems).toHaveBeenCalledWith(
        COMPANY_ID,
        STORE_ID,
      );
    });

    it('scopes get_billing_summary to the authenticated companyId only', async () => {
      mockBillingSummary.get.mockResolvedValue({});

      await service.runTool(
        'get_billing_summary',
        { companyId: OTHER_COMPANY_ID },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      );

      expect(mockBillingSummary.get).toHaveBeenCalledWith(COMPANY_ID);
    });
  });

  describe('range derivation', () => {
    it('resolves "7d" to a from/to range ending today', async () => {
      mockCommerceAnalytics.grossSalesCards.mockResolvedValue({});

      await service.runTool(
        'get_sales_summary',
        { range: '7d' },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      );

      const args = mockCommerceAnalytics.grossSalesCards.mock.calls[0][0];
      expect(args.from).toBeInstanceOf(Date);
      expect(args.to).toBeInstanceOf(Date);
      expect(args.from.getTime()).toBeLessThan(args.to.getTime());
    });

    it('falls back to "7d" when range is missing or invalid', async () => {
      mockCommerceAnalytics.grossSalesCards.mockResolvedValue({});

      await service.runTool(
        'get_sales_summary',
        { range: 'not-a-real-preset' },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      );

      const fallbackArgs =
        mockCommerceAnalytics.grossSalesCards.mock.calls[0][0];

      jest.clearAllMocks();
      mockCommerceAnalytics.grossSalesCards.mockResolvedValue({});

      await service.runTool(
        'get_sales_summary',
        { range: '7d' },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      );

      const explicit7dArgs =
        mockCommerceAnalytics.grossSalesCards.mock.calls[0][0];

      expect(fallbackArgs.from.toDateString()).toBe(
        explicit7dArgs.from.toDateString(),
      );
    });
  });

  describe('recent orders', () => {
    it('falls back to the latest orders when the period has none', async () => {
      mockCommerceAnalytics.recentOrders.mockResolvedValue([]);
      mockRecords.run.mockResolvedValue({ orders: [{ orderNumber: 'ORD-1' }] });
      const result = (await service.runTool(
        'get_recent_orders',
        { range: 'today', limit: 3 },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      )) as Record<string, unknown>;
      expect(result.note).toEqual(expect.any(String));
      expect(result.latest).toEqual({ orders: [{ orderNumber: 'ORD-1' }] });
      expect(mockRecords.run).toHaveBeenCalledWith(
        'find_orders',
        { limit: 3 },
        expect.objectContaining({ companyId: COMPANY_ID }),
        expect.anything(),
      );
    });
  });

  describe('record tools', () => {
    it('hands order, customer and booking tools to the records service with the turn scope', async () => {
      const scope = {
        companyId: COMPANY_ID,
        storeId: STORE_ID,
        userId: 'user-1',
        permissions: ['orders.read'],
      };
      // Set here: the suite resets mock implementations between tests.
      mockRecords.handles.mockImplementation(
        (name: string) => name === 'find_orders',
      );
      mockRecords.run.mockResolvedValue({ orders: [] });
      const result = await service.runTool(
        'find_orders',
        { search: '1043' },
        scope,
      );
      expect(result).toEqual({ orders: [] });
      expect(mockRecords.run).toHaveBeenCalledWith(
        'find_orders',
        { search: '1043' },
        scope,
        expect.objectContaining({
          range: expect.any(Function),
          planAllows: expect.any(Function),
        }),
      );
    });
  });

  describe('unknown tool', () => {
    it('returns an error payload instead of throwing', async () => {
      const result = await service.runTool(
        'not_a_real_tool',
        {},
        { companyId: COMPANY_ID, storeId: STORE_ID },
      );

      expect(result).toEqual({
        error: expect.stringContaining('not_a_real_tool'),
      });
    });
  });

  describe('amount normalization', () => {
    it('renames get_recent_orders totalMinor to total without dividing by 100 (orders.total is already a major-unit amount)', async () => {
      mockCommerceAnalytics.recentOrders.mockResolvedValue([
        { orderNumber: 'ORD-000091', totalMinor: 202000 },
      ]);

      const result = (await service.runTool(
        'get_recent_orders',
        { range: '90d' },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      )) as Record<string, unknown>[];

      expect(result[0]).toEqual({ orderNumber: 'ORD-000091', total: 202000 });
      expect(result[0]).not.toHaveProperty('totalMinor');
    });

    it('strips imageUrl from get_recent_orders itemsPreview (never useful to a text-only assistant)', async () => {
      mockCommerceAnalytics.recentOrders.mockResolvedValue([
        {
          orderNumber: 'ORD-000093',
          totalMinor: 703200,
          itemsPreview: [
            {
              productName: 'Duvet Cover',
              price: '60000',
              imageUrl: 'https://cdn.example.com/duvet.webp',
            },
          ],
        },
      ]);

      const result = (await service.runTool(
        'get_recent_orders',
        { range: '90d' },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      )) as Record<string, any>[];

      expect(result[0].itemsPreview[0]).toEqual({
        productName: 'Duvet Cover',
        price: '60000',
      });
      expect(result[0].itemsPreview[0]).not.toHaveProperty('imageUrl');
    });

    it('divides get_sales_summary grossSalesMinor by 100 (grossSalesCards.grossSalesMinor is a genuine minor-unit value)', async () => {
      mockCommerceAnalytics.grossSalesCards.mockResolvedValue({
        grossSalesMinor: 500000,
        totalOrders: 4,
      });

      const result = (await service.runTool(
        'get_sales_summary',
        { range: '7d' },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      )) as Record<string, unknown>;

      expect(result).toEqual({ grossSales: 5000, totalOrders: 4 });
      expect(result).not.toHaveProperty('grossSalesMinor');
    });

    it('divides get_recent_payments amountMinor by 100 (payments.amountMinor is a genuine minor-unit bigint)', async () => {
      mockCommerceAnalytics.latestPayments.mockResolvedValue([
        { orderNumber: 'ORD-000058', amountMinor: 42400000 },
      ]);

      const result = (await service.runTool(
        'get_recent_payments',
        { range: '30d' },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      )) as Record<string, unknown>[];

      expect(result[0]).toEqual({ orderNumber: 'ORD-000058', amount: 424000 });
      expect(result[0]).not.toHaveProperty('amountMinor');
    });

    it('names get_recent_payments methods in plain words', async () => {
      mockCommerceAnalytics.latestPayments.mockResolvedValue([
        {
          orderNumber: 'ORD-000058',
          amountMinor: 100,
          method: 'bank_transfer',
        },
        { orderNumber: 'ORD-000059', amountMinor: 100, method: 'pos' },
      ]);

      const result = (await service.runTool(
        'get_recent_payments',
        { range: '30d' },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      )) as Record<string, unknown>[];

      expect(result.map((p) => p.method)).toEqual([
        'Bank transfer',
        'POS machine',
      ]);
    });

    it('normalizes nested grossCards/recentOrders/latestPayments/topProducts inside get_store_overview', async () => {
      mockCommerceAnalytics.overview.mockResolvedValue({
        grossCards: { grossSalesMinor: 10000 },
        recentOrders: [{ orderNumber: 'ORD-1', totalMinor: 5000 }],
        latestPayments: [{ orderNumber: 'ORD-1', amountMinor: 500000 }],
        topProducts: [{ name: 'Widget', revenueMinor: 9000 }],
      });

      const result = (await service.runTool(
        'get_store_overview',
        { range: '7d' },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      )) as Record<string, any>;

      expect(result.grossCards).toEqual({ grossSales: 100 });
      expect(result.recentOrders[0]).toEqual({
        orderNumber: 'ORD-1',
        total: 5000,
      });
      expect(result.latestPayments[0]).toEqual({
        orderNumber: 'ORD-1',
        amount: 5000,
      });
      expect(result.topProducts[0]).toEqual({ name: 'Widget', revenue: 9000 });
    });
  });

  describe('dispatch correctness', () => {
    it('calls recentOrders for get_recent_orders with a capped limit', async () => {
      mockCommerceAnalytics.recentOrders.mockResolvedValue([]);

      await service.runTool(
        'get_recent_orders',
        { range: '90d', limit: 3 },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      );

      expect(mockCommerceAnalytics.recentOrders).toHaveBeenCalledWith(
        expect.objectContaining({
          companyId: COMPANY_ID,
          storeId: STORE_ID,
          limit: 3,
        }),
      );
    });

    it('caps get_recent_orders limit at 50', async () => {
      mockCommerceAnalytics.recentOrders.mockResolvedValue([]);

      await service.runTool(
        'get_recent_orders',
        { range: '90d', limit: 500 },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      );

      expect(mockCommerceAnalytics.recentOrders).toHaveBeenCalledWith(
        expect.objectContaining({ limit: 50 }),
      );
    });

    it('calls latestPayments for get_recent_payments', async () => {
      mockCommerceAnalytics.latestPayments.mockResolvedValue([]);

      await service.runTool(
        'get_recent_payments',
        { range: '30d' },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      );

      expect(mockCommerceAnalytics.latestPayments).toHaveBeenCalled();
    });

    it('calls fulfillmentStats for get_fulfillment_stats', async () => {
      mockExtendedAnalytics.fulfillmentStats.mockResolvedValue({});

      await service.runTool(
        'get_fulfillment_stats',
        { range: '30d' },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      );

      expect(mockExtendedAnalytics.fulfillmentStats).toHaveBeenCalled();
    });

    it('scopes get_invoice_status_summary to the authenticated companyId/storeId', async () => {
      mockInvoiceService.getInvoiceStatusSummary.mockResolvedValue({
        byStatus: {},
        unpaid: { count: 0, outstandingBalanceMinor: 0 },
      });

      await service.runTool(
        'get_invoice_status_summary',
        { companyId: OTHER_COMPANY_ID, storeId: OTHER_STORE_ID },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      );

      expect(mockInvoiceService.getInvoiceStatusSummary).toHaveBeenCalledWith(
        COMPANY_ID,
        { storeId: STORE_ID },
      );
    });

    it('converts outstandingBalanceMinor from minor to major units per status and for the unpaid rollup', async () => {
      mockInvoiceService.getInvoiceStatusSummary.mockResolvedValue({
        byStatus: {
          paid: { count: 5, outstandingBalanceMinor: 0 },
          issued: { count: 2, outstandingBalanceMinor: 1_000_000 },
          partially_paid: { count: 1, outstandingBalanceMinor: 250_000 },
        },
        unpaid: { count: 3, outstandingBalanceMinor: 1_250_000 },
      });

      const result = await service.runTool(
        'get_invoice_status_summary',
        {},
        { companyId: COMPANY_ID, storeId: STORE_ID },
      );

      expect(result).toEqual({
        byStatus: {
          paid: { count: 5, outstandingBalance: 0 },
          issued: { count: 2, outstandingBalance: 10_000 },
          partially_paid: { count: 1, outstandingBalance: 2_500 },
        },
        unpaid: { count: 3, outstandingBalance: 12_500 },
      });
    });

    it('calls newVsReturning and converts revenue fields to major units for get_new_vs_returning_customers', async () => {
      mockExtendedAnalytics.newVsReturning.mockResolvedValue([
        {
          period: '2026-07-01',
          newCustomers: 4,
          returningCustomers: 2,
          newRevenue: 500_000,
          returningRevenue: 250_000,
        },
      ]);

      const result = await service.runTool(
        'get_new_vs_returning_customers',
        { range: '7d' },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      );

      expect(mockExtendedAnalytics.newVsReturning).toHaveBeenCalledWith(
        expect.objectContaining({ companyId: COMPANY_ID, storeId: STORE_ID }),
      );
      expect(result).toEqual([
        {
          period: '2026-07-01',
          newCustomers: 4,
          returningCustomers: 2,
          newRevenue: 5_000,
          returningRevenue: 2_500,
        },
      ]);
    });

    it('calls ordersByChannelPie and converts revenueMinor for get_orders_by_channel', async () => {
      mockCommerceAnalytics.ordersByChannelPie.mockResolvedValue([
        {
          channel: 'online',
          label: 'Online',
          value: 10,
          ordersCount: 10,
          revenueMinor: 1_000_000,
        },
      ]);

      const result = await service.runTool(
        'get_orders_by_channel',
        { range: '30d' },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      );

      expect(mockCommerceAnalytics.ordersByChannelPie).toHaveBeenCalledWith(
        expect.objectContaining({ companyId: COMPANY_ID, storeId: STORE_ID }),
      );
      expect(result).toEqual([
        {
          channel: 'online',
          label: 'Online',
          value: 10,
          ordersCount: 10,
          revenue: 10_000,
        },
      ]);
    });

    it('scopes get_abandoned_carts to the authenticated storeId and applies a default limit', async () => {
      mockAbandonedCart.listAbandonedCarts.mockResolvedValue([]);

      await service.runTool(
        'get_abandoned_carts',
        {},
        { companyId: COMPANY_ID, storeId: STORE_ID },
      );

      expect(mockAbandonedCart.listAbandonedCarts).toHaveBeenCalledWith(
        COMPANY_ID,
        { limit: 10, offset: 0, storeId: STORE_ID },
      );
    });

    it('combines settings and top customers for get_loyalty_summary', async () => {
      mockLoyalty.getSettings.mockResolvedValue({ enabled: true });
      mockLoyalty.getTopCustomers.mockResolvedValue([
        { customerId: 'c1', points: 100 },
      ]);

      const result = await service.runTool(
        'get_loyalty_summary',
        {},
        { companyId: COMPANY_ID, storeId: STORE_ID },
      );

      expect(mockLoyalty.getSettings).toHaveBeenCalledWith(COMPANY_ID);
      expect(mockLoyalty.getTopCustomers).toHaveBeenCalledWith(COMPANY_ID, 10);
      expect(result).toEqual({
        settings: { enabled: true },
        topCustomers: [{ customerId: 'c1', points: 100 }],
      });
    });

    it('scopes get_inventory_transfers to the authenticated companyId/storeId', async () => {
      mockInventoryTransfers.listTransfers.mockResolvedValue([]);

      await service.runTool(
        'get_inventory_transfers',
        {},
        { companyId: COMPANY_ID, storeId: STORE_ID },
      );

      expect(mockInventoryTransfers.listTransfers).toHaveBeenCalledWith(
        COMPANY_ID,
        STORE_ID,
      );
    });

    it('scopes get_campaign_performance to the authenticated storeId and applies a default limit', async () => {
      mockCampaigns.list.mockResolvedValue({
        rows: [{ id: 'camp1', sentCount: 100, openCount: 40 }],
        count: 1,
        limit: 10,
        offset: 0,
      });

      const result = await service.runTool(
        'get_campaign_performance',
        {},
        { companyId: COMPANY_ID, storeId: STORE_ID },
      );

      expect(mockCampaigns.list).toHaveBeenCalledWith(COMPANY_ID, {
        storeId: STORE_ID,
        limit: 10,
      });
      expect(result).toEqual([{ id: 'camp1', sentCount: 100, openCount: 40 }]);
    });

    it('scopes get_top_customers to the authenticated companyId/storeId, applies a default limit, and converts totalSpendMinor to major units', async () => {
      mockAdminCustomers.getTopSpendingCustomers.mockResolvedValue([
        {
          id: 'cust1',
          displayName: 'Jane Doe',
          orderCount: 12,
          totalSpendMinor: 5_000_000,
        },
      ]);

      const result = await service.runTool(
        'get_top_customers',
        { companyId: OTHER_COMPANY_ID, storeId: OTHER_STORE_ID },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      );

      expect(mockAdminCustomers.getTopSpendingCustomers).toHaveBeenCalledWith(
        COMPANY_ID,
        { storeId: STORE_ID, limit: 10 },
      );
      expect(result).toEqual({
        // Labelled all-time, so it can't be passed off as "this month".
        period: 'all_time',
        note: expect.stringContaining('NOT a date range'),
        customers: [
          {
            id: 'cust1',
            displayName: 'Jane Doe',
            orderCount: 12,
            totalSpend: 50_000,
          },
        ],
      });
    });

    it('converts minor units Postgres returns as text (big sums), not just numbers', async () => {
      mockAdminCustomers.getTopSpendingCustomers.mockResolvedValue([
        // SUM() over bigint comes back from node-postgres as a string.
        {
          id: 'c1',
          displayName: 'Adebayo',
          orderCount: '5',
          totalSpendMinor: '84360000',
        },
      ]);
      const result = (await service.runTool(
        'get_top_customers',
        {},
        { companyId: COMPANY_ID, storeId: STORE_ID },
      )) as { customers: Record<string, unknown>[] };
      expect(result.customers[0].totalSpend).toBe(843_600);
    });

    it('answers about the business, its locations and its team, scoped to the turn (never the model)', async () => {
      mockBusiness.businessProfile.mockResolvedValue({
        company: { name: 'LSA Home' },
        stores: [],
      });
      mockBusiness.locations.mockResolvedValue([
        { name: 'Lekki', type: 'shop' },
      ]);
      mockBusiness.teamMembers.mockResolvedValue([
        { name: 'Amaka Okoye', role: 'owner' },
      ]);
      const scope = { companyId: COMPANY_ID, storeId: STORE_ID };
      const sneaky = { companyId: OTHER_COMPANY_ID, storeId: OTHER_STORE_ID };

      expect(
        await service.runTool('get_business_profile', sneaky, scope),
      ).toEqual({
        company: { name: 'LSA Home' },
        stores: [],
      });
      expect(mockBusiness.businessProfile).toHaveBeenCalledWith(COMPANY_ID);
      await service.runTool('get_locations', sneaky, scope);
      expect(mockBusiness.locations).toHaveBeenCalledWith(COMPANY_ID, STORE_ID);
      await service.runTool('get_team_members', sneaky, scope);
      expect(mockBusiness.teamMembers).toHaveBeenCalledWith(COMPANY_ID);
    });

    describe('run_report', () => {
      const OWNER = {
        companyId: COMPANY_ID,
        storeId: STORE_ID,
        permissions: ['reports.read'],
      };
      const REPORT = {
        columns: [
          {
            field: 'customer',
            title: 'Customer',
            linkTo: { hrefBase: '/customers', idField: 'customerId' },
          },
          { field: 'total', title: 'Total', money: true },
        ],
        rows: [
          { customerId: 'c1', customer: 'Adebayo Interiors', total: 1178000 },
          { customerId: '', customer: 'Unknown customer', total: 2234500 },
          { customerId: 'c3', customer: 'Cedar Court', total: 950000 },
        ],
        totals: { customer: 'Total', total: 4362500 },
        period: {
          from: '2026-11-01T00:00:00.000Z',
          to: '2026-11-17T23:59:59.999Z',
        },
      };

      beforeEach(() => {
        mockSubscriptions.getWithPlan.mockResolvedValue({
          status: 'active',
          plan: { name: 'Pro' },
          currentPeriodEnd: new Date(Date.now() + 86_400_000),
        });
        mockReportRunner.data.mockResolvedValue(REPORT);
      });

      it("runs a period report for the turn's store, trims rows, links names and keeps totals", async () => {
        const result = (await service.runTool(
          'run_report',
          {
            report: 'sales_by_customer',
            range: 'last_month',
            limit: 2,
            companyId: OTHER_COMPANY_ID,
          },
          OWNER,
        )) as Record<string, any>;
        const call = mockReportRunner.data.mock.calls[0][0];
        expect(call).toMatchObject({
          companyId: COMPANY_ID,
          storeId: STORE_ID,
          reportKey: 'sales_by_customer',
        });
        expect(new Date(call.from) < new Date(call.to)).toBe(true);
        expect(result.rows).toEqual([
          { customer: '[Adebayo Interiors](/customers/c1)', total: 1178000 },
          // No record to open: the name stays plain.
          { customer: 'Unknown customer', total: 2234500 },
        ]);
        expect(result).toMatchObject({
          key: 'sales_by_customer',
          rowCount: 3,
          truncated: true,
          totals: { total: 4362500 },
          link: '/reports/sales_by_customer',
        });
      });

      it('takes exact dates when no preset fits', async () => {
        await service.runTool(
          'run_report',
          { report: 'profit_and_loss', from: '2026-03-01', to: '2026-03-31' },
          OWNER,
        );
        const call = mockReportRunner.data.mock.calls[0][0];
        expect(call.from.startsWith('2026-03-01')).toBe(true);
        expect(call.to.startsWith('2026-03-31')).toBe(true);
      });

      it('gives snapshot reports no period, and filters by a location name when the report can', async () => {
        mockBusiness.locationIdByName.mockResolvedValue('loc-ikeja');
        await service.runTool(
          'run_report',
          { report: 'stock_snapshot', range: 'last_month', location: 'ikeja' },
          OWNER,
        );
        const call = mockReportRunner.data.mock.calls[0][0];
        expect(call.from).toBeUndefined();
        expect(call.locationId).toBe('loc-ikeja');
        expect(mockBusiness.locationIdByName).toHaveBeenCalledWith(
          COMPANY_ID,
          STORE_ID,
          'ikeja',
        );
      });

      it("says when a report can't be filtered by location, and when the location doesn't exist", async () => {
        const noFilter = (await service.runTool(
          'run_report',
          { report: 'sales_by_item', location: 'Ikeja' },
          OWNER,
        )) as Record<string, any>;
        expect(noFilter.note).toContain("can't be filtered");
        mockBusiness.locationIdByName.mockResolvedValue(undefined);
        const missing = (await service.runTool(
          'run_report',
          { report: 'stock_snapshot', location: 'Mars' },
          OWNER,
        )) as Record<string, any>;
        expect(missing.error).toContain('no location called "Mars"');
      });

      it("refuses a report outside the person's permissions, or without them", async () => {
        const stockOnly = { ...OWNER, permissions: ['reports.inventory'] };
        expect(
          await service.runTool(
            'run_report',
            { report: 'profit_and_loss' },
            stockOnly,
          ),
        ).toEqual({ error: "This person's role doesn't include this report." });
        expect(
          await service.runTool(
            'run_report',
            { report: 'profit_and_loss' },
            { companyId: COMPANY_ID, storeId: STORE_ID },
          ),
        ).toEqual({ error: "This person's role doesn't include this report." });
        expect(mockReportRunner.data).not.toHaveBeenCalled();
      });

      it('follows the plan like the Reports page: blocked without it, open on a trial', async () => {
        mockSubscriptions.getWithPlan.mockResolvedValue({
          status: 'active',
          plan: { name: 'Free' },
          currentPeriodEnd: new Date(Date.now() + 86_400_000),
        });
        const blocked = (await service.runTool(
          'run_report',
          { report: 'sales_by_item' },
          OWNER,
        )) as Record<string, any>;
        expect(blocked.error).toContain('higher plan');
        expect(mockReportRunner.data).not.toHaveBeenCalled();

        mockSubscriptions.getWithPlan.mockResolvedValue({
          status: 'trialing',
          plan: { name: 'Free' },
          trialEndsAt: new Date(Date.now() + 86_400_000),
          currentPeriodEnd: new Date(Date.now() + 86_400_000),
        });
        await service.runTool('run_report', { report: 'sales_by_item' }, OWNER);
        expect(mockReportRunner.data).toHaveBeenCalled();
      });

      it('top customers for a period come from the Sales by Customer report', async () => {
        const result = (await service.runTool(
          'get_top_customers',
          { range: 'this_year', limit: 5 },
          OWNER,
        )) as Record<string, any>;
        expect(mockReportRunner.data.mock.calls[0][0]).toMatchObject({
          reportKey: 'sales_by_customer',
          storeId: STORE_ID,
        });
        expect(result.key).toBe('sales_by_customer');
        expect(
          mockAdminCustomers.getTopSpendingCustomers,
        ).not.toHaveBeenCalled();
      });

      it("falls back to all-time top customers, saying why, when the period report isn't allowed", async () => {
        mockAdminCustomers.getTopSpendingCustomers.mockResolvedValue([]);
        const result = (await service.runTool(
          'get_top_customers',
          { range: 'this_year' },
          {
            companyId: COMPANY_ID,
            storeId: STORE_ID,
            permissions: ['analytics.read'],
          },
        )) as Record<string, any>;
        expect(result.period).toBe('all_time');
        expect(result.note).toContain('all-time figures');
        expect(mockReportRunner.data).not.toHaveBeenCalled();
      });

      it('names an unknown report instead of guessing', async () => {
        expect(
          await service.runTool('run_report', { report: 'everything' }, OWNER),
        ).toEqual({ error: 'There\'s no report called "everything".' });
      });
    });

    it('caps get_top_customers limit at 50', async () => {
      mockAdminCustomers.getTopSpendingCustomers.mockResolvedValue([]);

      await service.runTool(
        'get_top_customers',
        { limit: 500 },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      );

      expect(mockAdminCustomers.getTopSpendingCustomers).toHaveBeenCalledWith(
        COMPANY_ID,
        { storeId: STORE_ID, limit: 50 },
      );
    });

    it('scopes get_invoices to the authenticated companyId/storeId, passes status filter, and normalizes amount fields', async () => {
      mockInvoiceService.listInvoices.mockResolvedValue({
        rows: [
          {
            id: 'inv1',
            number: 'INV-000100',
            status: 'issued',
            orderId: 'ord1',
            meta: { orderNumber: 'ORD-000092' },
            customerSnapshot: { name: 'Jane Doe' },
            dueAt: '2026-08-01',
            issuedAt: '2026-07-01',
            createdAt: '2026-07-01',
            totalMinor: 21_800_000,
            paidMinor: 0,
            balanceMinor: 21_800_000,
          },
        ],
        count: 1,
        limit: 10,
        offset: 0,
      });

      const result = await service.runTool(
        'get_invoices',
        {
          status: 'issued',
          companyId: OTHER_COMPANY_ID,
          storeId: OTHER_STORE_ID,
        },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      );

      expect(mockInvoiceService.listInvoices).toHaveBeenCalledWith(COMPANY_ID, {
        storeId: STORE_ID,
        status: 'issued',
        limit: 10,
        offset: 0,
      });
      expect(result).toEqual([
        {
          id: 'inv1',
          invoiceNumber: 'INV-000100',
          status: 'issued',
          orderId: 'ord1',
          orderNumber: 'ORD-000092',
          customerName: 'Jane Doe',
          dueAt: '2026-08-01',
          issuedAt: '2026-07-01',
          createdAt: '2026-07-01',
          total: 218_000,
          paid: 0,
          outstandingBalance: 218_000,
        },
      ]);
    });

    it('caps get_invoices limit at 50', async () => {
      mockInvoiceService.listInvoices.mockResolvedValue({
        rows: [],
        count: 0,
        limit: 50,
        offset: 0,
      });

      await service.runTool(
        'get_invoices',
        { limit: 500 },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      );

      expect(mockInvoiceService.listInvoices).toHaveBeenCalledWith(
        COMPANY_ID,
        expect.objectContaining({ limit: 50 }),
      );
    });

    it('finds a matching guide for get_how_to_guide by topic keyword', async () => {
      const result = (await service.runTool(
        'get_how_to_guide',
        { topic: 'email campaign' },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      )) as Record<string, unknown>;

      expect(result.found).toBe(true);
      expect(result.route).toBe('/marketing/campaigns/new');
      expect(Array.isArray(result.steps)).toBe(true);
    });

    // Retrieval regressions, all observed for real: the matcher used to
    // return a confidently WRONG guide for each of these. Handing a merchant
    // verified-looking steps for a different task is worse than admitting
    // no guide exists, so each case asserts either the right guide or
    // found: false — never a plausible-looking neighbour.
    it.each([
      // [topic, expected guide title or null for found:false]
      ['make changes to inventories', 'Adjust or correct stock quantity'],
      ['update stock', 'Adjust or correct stock quantity'],
      ['add a product', 'Add a new product'],
      ['create a product', 'Add a new product'],
      [
        'refund an order',
        'Refund an order, or take items back (returns and exchanges), including till sales',
      ],
      [
        'cancel an order',
        'Cancel an order that has not been fulfilled (or delete a draft)',
      ],
      ['dispatch an order', 'Dispatch/ship an order'],
      ['fulfill an order', 'Fulfill an order (or send it to the warehouse)'],
      ['edit a product', 'Edit, archive or delete a product'],
      ['delete a product', 'Edit, archive or delete a product'],
      [
        'booking schedule',
        'Set booking working hours, days off and appointments',
      ],
      ['buy credits', 'Buy or top up marketing credits'],
      ['lay buy', 'Convert an order to lay-buy (goods now, pay later)'],
      ['audit logs', 'See who changed something (audit logs)'],
      ['upload logo', 'Change business details, store name or logo'],
      // Regression: the credits guide's old 'email credits' keyword hijacked
      // every email-related question.
      ['sender email', 'Send an email marketing campaign'],
      ['change my password', 'Reset or change your password'],
      ['2fa', 'Set up two-factor authentication (2FA)'],
      ['export a report', 'View and export a report'],
      ['custom domain', 'Connect a custom domain or change your subdomain'],
      ['create a new store', 'Create another store, or switch between stores'],
      ['contact form submissions', 'Read and reply to contact form messages'],
      ['onboarding', 'Finish store setup (onboarding checklist)'],
      // The till is an admin page (/sales/transaction) with its own
      // guides; "pos" once fell through to found: false, and the model
      // answered "I don't have a verified guide on how the POS works".
      ['pos', 'How the till (Point of Sale) works, start to finish'],
      ['hold a sale', 'Hold (park) a till sale and pick it up later'],
      ['sell offline', 'Sell offline on the POS app (no internet)'],
      ['print receipt', 'Print, reprint or email a receipt for a sale'],
      [
        'barcode scanner',
        'Scan a barcode or search to add items at the till (works with USB or Bluetooth scanners), or sell a custom item',
      ],
      [
        'payment first',
        'Payment First at the till: send to an invoice, take a deposit, hold stock (Enterprise)',
      ],
      ['customer store credit', 'Give a customer store credit'],
      [
        'cancel subscription',
        'Change, upgrade or cancel your subscription plan',
      ],
      ['set up a booking', 'Create a bookable service'],
      // Guides rewritten on 2026-11-17, when the old ones said discount
      // codes and payment links did not exist.
      [
        'discount code',
        'Create a discount code (coupon) for your online store',
      ],
      [
        'payment link',
        'Create a payment link to get paid without the storefront',
      ],
      [
        'request stock',
        'Request stock for your shop from another location (Sales Leads)',
      ],
      ['plugins', 'Turn features on or off (Plugins)'],
      [
        'bank account',
        'Add a bank account (for card payouts, invoices and bank transfers)',
      ],
      [
        'shipping',
        'Set up delivery options and fees (by region or weight, with free delivery)',
      ],
      [
        'transfer stock',
        'Move stock between locations (transfers: dispatch and receive)',
      ],
      ['print labels', 'Generate barcodes and print labels'],
    ])('resolves %s correctly', async (topic, expectedTitle) => {
      const result = (await service.runTool(
        'get_how_to_guide',
        { topic },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      )) as Record<string, unknown>;

      if (expectedTitle === null) {
        expect(result).toEqual({ found: false });
      } else {
        expect(result.found).toBe(true);
        expect(result.title).toBe(expectedTitle);
      }
    });

    it.each([
      ['get_products', () => mockProducts.listProductsAdmin],
      ['get_product_status_counts', () => mockProducts.getStatusCounts],
      ['get_discount_codes', () => mockDiscountCodes.list],
      ['get_shipping_options', () => mockShippingOptions.list],
      ['get_tax_rates', () => mockTax.list],
      ['get_customer_store_credit', () => mockStoreCredit.lookup],
    ])(
      '%s ignores model-supplied companyId/storeId and uses the authenticated scope',
      async (tool, getMock) => {
        getMock().mockResolvedValue([]);

        await service.runTool(
          tool,
          { companyId: OTHER_COMPANY_ID, storeId: OTHER_STORE_ID },
          { companyId: COMPANY_ID, storeId: STORE_ID },
        );

        const call = getMock().mock.calls[0];
        const serialized = JSON.stringify(call);
        expect(serialized).toContain(COMPANY_ID);
        expect(serialized).not.toContain(OTHER_COMPANY_ID);
        expect(serialized).not.toContain(OTHER_STORE_ID);
      },
    );

    it('caps get_products limit at 50 however large the model asks for', async () => {
      mockProducts.listProductsAdmin.mockResolvedValue([]);

      await service.runTool(
        'get_products',
        { limit: 5000 },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      );

      expect(mockProducts.listProductsAdmin).toHaveBeenCalledWith(
        COMPANY_ID,
        expect.objectContaining({ limit: 50 }),
      );
    });

    it('searches stock by SKU through the inventory overview', async () => {
      mockInventoryStock.getInventoryOverview.mockResolvedValue([]);

      await service.runTool(
        'get_stock_by_sku',
        { search: 'TSHIRT-RED-M' },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      );

      expect(mockInventoryStock.getInventoryOverview).toHaveBeenCalledWith(
        COMPANY_ID,
        expect.objectContaining({
          storeId: STORE_ID,
          search: 'TSHIRT-RED-M',
        }),
      );
    });

    it('generates product copy and flags it as an unsaved suggestion', async () => {
      mockProductContent.generate.mockResolvedValue({
        description: '<p>A soft cotton tee.</p>',
        details: '<ul><li>100% cotton</li></ul>',
        howItFeelsAndLooks: 'Soft.',
        whyYouWillLoveIt: 'Comfortable.',
      });

      const result = (await service.runTool(
        'generate_product_copy',
        { name: 'Classic T-Shirt', categoryNames: ['Tops'] },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      )) as Record<string, unknown>;

      // storeId comes from the authenticated scope, never the model args.
      expect(mockProductContent.generate).toHaveBeenCalledWith(
        expect.objectContaining({
          storeId: STORE_ID,
          name: 'Classic T-Shirt',
          categoryNames: ['Tops'],
        }),
      );
      // The flags are what stop the model claiming it saved the copy.
      expect(result.suggestion).toBe(true);
      expect(result.savedToProduct).toBe(false);
      expect(result.description).toBe('<p>A soft cotton tee.</p>');
    });

    it('asks for a product name instead of generating copy without one', async () => {
      const result = (await service.runTool(
        'generate_product_copy',
        { name: '   ' },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      )) as Record<string, unknown>;

      expect(result.error).toEqual(expect.any(String));
      expect(mockProductContent.generate).not.toHaveBeenCalled();
    });

    it('generates SEO content and flags it as an unsaved suggestion', async () => {
      mockSeoGeneration.generate.mockResolvedValue({
        seoTitle: 'Classic T-Shirt',
        seoDescription: 'A soft cotton tee.',
      });

      const result = (await service.runTool(
        'generate_seo_content',
        { entityType: 'product', name: 'Classic T-Shirt' },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      )) as Record<string, unknown>;

      expect(result.suggestion).toBe(true);
      expect(result.savedToPage).toBe(false);
      expect(result.seoTitle).toBe('Classic T-Shirt');
    });

    it('rejects an unknown entityType for generate_seo_content', async () => {
      const result = (await service.runTool(
        'generate_seo_content',
        { entityType: 'invoice' },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      )) as Record<string, unknown>;

      expect(result.error).toEqual(expect.any(String));
      expect(mockSeoGeneration.generate).not.toHaveBeenCalled();
    });

    describe('get_how_to_guide by id', () => {
      const run = (args: Record<string, unknown>, channel?: 'mobile') =>
        service.runTool('get_how_to_guide', args, {
          companyId: COMPANY_ID,
          storeId: STORE_ID,
          ...(channel ? { channel } : {}),
        }) as Promise<Record<string, unknown>>;

      it('returns the guide the model picked by id, whatever the topic says', async () => {
        const result = await run({
          guide: 'pos_hold_sale',
          topic: 'something unrelated',
        });
        expect(result.found).toBe(true);
        expect(result.title).toBe(
          'Hold (park) a till sale and pick it up later',
        );
        expect(result.route).toBe('/sales/transaction');
      });

      it('takes a topic that spells out a guide id as that guide', async () => {
        // The eval caught "store credit add" landing on creating a store.
        const result = await run({ guide: 'none', topic: 'store credit add' });
        expect(result.title).toBe('Give a customer store credit');
      });

      it('falls back to keyword matching when the id is not a guide', async () => {
        const result = await run({ guide: 'email_campaigns' });
        expect(result.found).toBe(true);
        expect(result.route).toBe('/marketing/campaigns/new');
      });

      it('serves the mobile note for a web-only guide in the app', async () => {
        const result = await run({ guide: 'pos_how_it_works' }, 'mobile');
        expect(result.webOnly).toBe(true);
        expect(String((result.steps as string[])[0])).toContain(
          'SalesCenta POS app',
        );
      });

      it('lists every guide id and title in the tool schema', () => {
        const schema = ASSISTANT_TOOL_SCHEMAS.find(
          (t) =>
            t.type === 'function' && t.function.name === 'get_how_to_guide',
        );
        const fn = (
          schema as { function: { description?: string; parameters?: unknown } }
        ).function;
        const params = fn.parameters as {
          properties: { guide: { enum: string[] } };
          required?: string[];
        };
        // Every guide, plus an explicit "none" when nothing fits; the
        // choice is required, so the model can't send only a topic.
        expect(params.properties.guide.enum).toEqual([
          ...HOW_TO_GUIDES.map((g) => g.id),
          'none',
        ]);
        expect(params.required).toEqual(['guide']);
        for (const g of HOW_TO_GUIDES) {
          expect(fn.description).toContain(`${g.id}: ${g.title}`);
        }
      });

      it('keeps guide ids unique and every guide complete', () => {
        const ids = HOW_TO_GUIDES.map((g) => g.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const g of HOW_TO_GUIDES) {
          expect(g.id).toMatch(/^[a-z0-9_]+$/);
          expect(g.route.startsWith('/')).toBe(true);
          expect(g.steps.length).toBeGreaterThan(0);
          expect(g.keywords.length).toBeGreaterThan(0);
        }
      });
    });

    it('returns found: false for get_how_to_guide when no guide matches', async () => {
      const result = await service.runTool(
        'get_how_to_guide',
        { topic: 'how do I fly to the moon' },
        { companyId: COMPANY_ID, storeId: STORE_ID },
      );

      expect(result).toEqual({ found: false });
    });
  });
});
