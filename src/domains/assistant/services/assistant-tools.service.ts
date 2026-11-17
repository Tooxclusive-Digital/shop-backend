import { StoreCreditService } from 'src/domains/customers/store-credit/store-credit.service';
import { Injectable } from '@nestjs/common';
import type OpenAI from 'openai';
import { resolvePreset, Preset } from 'src/infrastructure/utils/resolve-preset';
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
import { ProductsService } from 'src/domains/catalog/services/products.service';
import { DiscountCodesService } from 'src/domains/commerce/discounts/services/discount-codes.service';
import { ShippingOptionsService } from 'src/domains/fulfillment/shipping/services/shipping-options.service';
import { TaxService } from 'src/domains/billing/tax/tax.service';
import { ProductContentGenerationService } from './product-content-generation.service';
import { SeoGenerationService } from './seo-generation.service';
import { HOW_TO_GUIDES } from '../data/how-to-guides';
import { AssistantBusinessService } from './assistant-business.service';
import {
  AssistantRecordsService,
  RECORD_TOOL_SCHEMAS,
} from './assistant-records.service';
import {
  REPORT_RANGES,
  REPORT_ROWS_DEFAULT,
  REPORT_ROWS_MAX,
  runReportSchema,
  shapeReport,
} from './assistant-reports';
import { ReportRunnerService } from 'src/domains/reports/services/report-runner.service';
import { canRunReport, findReport } from 'src/domains/reports/report-registry';
import {
  resolveDateRange,
  type ReportDatePreset,
} from 'src/domains/reports/report-date-range';
import { CompanySubscriptionsService } from 'src/domains/subscriptions/services/company-subscriptions.service';
import { isSubscriptionUsable } from 'src/domains/subscriptions/subscription-status.util';
import { planHasFeature } from 'src/domains/subscriptions/plan-features.map';
import type { PlanFeatureKey } from 'src/domains/subscriptions/plan-feature-key';
import { paymentMethodLabel } from 'src/domains/billing/payment/payment-method-label';

// Every tool call is scoped by companyId/storeId taken from the
// AUTHENTICATED request, never from model-supplied arguments — see
// AssistantChatService.chat(), which always overrides these two fields
// before dispatching to a tool, so a prompt-injected message can never read
// another company's data.
export type ToolScope = {
  companyId: string;
  storeId: string;
  /** Which client is asking — how-to guides differ between web and app. */
  channel?: 'web' | 'mobile';
  /** The person's permissions, for tools checked per item (run_report).
   * From the signed turn context; without them those tools refuse. */
  permissions?: string[];
  /** The person asking, from the signed turn context: order tools see
   * only their locations' orders, like the Orders page. */
  userId?: string;
};

const RANGE_PRESETS: Preset[] = [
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

/**
 * get_how_to_guide, listing every guide by id and title so the model picks
 * the one that matches by meaning. Keyword matching alone collided once
 * there were enough guides; it stays as the fallback for a free-text topic.
 */
function howToGuideSchema(): OpenAI.Chat.Completions.ChatCompletionTool {
  const catalogue = HOW_TO_GUIDES.map((g) => `${g.id}: ${g.title}`).join('\n');
  return {
    type: 'function',
    function: {
      name: 'get_how_to_guide',
      description:
        'Get verified, step-by-step instructions for doing something in SalesCenta: the admin, the till (Point of Sale), the POS app or the mobile app. ALWAYS use this for "how do I / how to / how can I / where do I" questions about doing something, and never invent steps from general knowledge, since the real screens may differ from a guess. ' +
        'Pick the guide whose title matches the task and pass its id as guide. Only if none fits, pass guide "none" and say the task in topic.\n' +
        `Guides:\n${catalogue}`,
      parameters: {
        type: 'object',
        properties: {
          guide: {
            type: 'string',
            enum: [...HOW_TO_GUIDES.map((g) => g.id), 'none'],
            description:
              'The id of the guide that matches the task, or "none" when no guide fits.',
          },
          topic: {
            type: 'string',
            description:
              'Only with guide "none": a short description of the task, e.g. "export customers".',
          },
        },
        // A required choice: left optional, the model sometimes sent only
        // a topic, and keywords matched "store credit" to creating a store.
        required: ['guide'],
      },
    },
  };
}

export const ASSISTANT_TOOL_SCHEMAS: OpenAI.Chat.Completions.ChatCompletionTool[] =
  [
    {
      type: 'function',
      function: {
        name: 'get_store_overview',
        description:
          'Get a general SUMMARY of the store\'s recent performance: gross sales totals, order counts, top-selling products. Use this for broad questions like "how\'s my store doing". Do NOT use this for questions asking to list or describe specific individual orders — use get_recent_orders for those instead.',
        parameters: {
          type: 'object',
          properties: {
            range: {
              type: 'string',
              enum: RANGE_PRESETS,
              description:
                'Time range for the overview. Use "7d" for "this week", "30d" or "last_month" for "this month".',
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
        description:
          'Orders within a date range, for questions about a period ("orders this week"). For "my latest orders" with no period, or to search by number, customer or status, use find_orders instead: it needs no range. List recent individual orders with their order number, status, total, and date. Each result also includes an internal "id" — always render the order number as a markdown link to /sales/orders/{id}, e.g. [ORD-000097](/sales/orders/<id>), never print the bare order number or the raw id. Use this for any question asking to list, show, or describe specific orders — e.g. "give me a list of my last 3 orders", "what was my last order", "show me pending orders". Always use this tool (not get_store_overview) when the merchant wants to see actual order-by-order detail rather than a summary.',
        parameters: {
          type: 'object',
          properties: {
            range: {
              type: 'string',
              enum: RANGE_PRESETS,
              description:
                'Time range to search within. Use a wide range like "90d" if unsure, so recent orders aren\'t missed.',
            },
            limit: {
              type: 'number',
              description:
                'How many orders to return. Default 10. Use the number the merchant asked for (e.g. "last 3 orders" → 3).',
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
        description:
          'Get order counts (total, fulfilled, on-hold) and gross sales for a specific time range, compared to the previous equivalent period. Use for questions like "how many orders this week" or "how much revenue did I make this month".',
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
        description:
          'List product variants that are at or below their safety stock threshold at the store\'s default warehouse. Use for questions like "which products are low on stock" or "what do I need to restock".',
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
        description:
          'Get details about the MERCHANT\'S OWN platform subscription and credits: current plan (including its credit allotment), pending/past credit topup requests, and subscription invoices (what this store owes the platform for using it). This is NOT about customer payments for orders — use get_recent_payments for those instead. Use this for questions like "what plan am I on", "how many credits do I have", "do I have pending credit topups", or "do I owe the platform anything".',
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
        description:
          'List the most recent CUSTOMER PAYMENTS actually received (from customers paying for orders — e.g. card, bank transfer, POS, cash). Each result is a payment record: identify each one by its "orderNumber" (the order it paid for — this is what merchants recognize), then show method, amount, status, and date. Do NOT lead with "invoiceNumber" or the payment\'s own "id"/"reference" — those are internal identifiers, not what the merchant recognizes. Each result also includes "orderId" and (if present) "invoiceId" — always render the orderNumber as a markdown link to /sales/orders/{orderId}, and if invoiceNumber is present render it as a markdown link to /sales/invoices/{invoiceId}; never print either as bare text or print a raw id. Use for questions like "have I been paid recently", "show me recent payments", or "what were my last payments".',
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
        description:
          'Get a full breakdown of customer-facing sales invoices by status — draft, issued, partially_paid, paid, void — each with a count and outstanding balance, plus a ready-made "unpaid" rollup (issued + partially_paid combined). Use for ANY question about invoice counts or amounts by status, e.g. "how many invoices are unpaid", "how many invoices are paid", "how many draft invoices do I have". This gives the AGGREGATE breakdown only — use get_invoices instead when the merchant wants to see or list the actual individual invoices (e.g. "show me my unpaid invoices", "list draft invoices"). This is about customer-facing sales invoices, NOT the merchant\'s own platform subscription billing — use get_billing_summary for that instead. For "who owes us money", "how much do customers owe me", outstanding balances by customer or how overdue invoices are, use run_report with ar_aging_summary (or customer_balance_summary) instead: drafts are not owed by anyone yet.',
        parameters: {
          type: 'object',
          properties: {},
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_invoices',
        description:
          'List individual customer-facing sales invoices with full detail: invoice number, status (draft/issued/partially_paid/paid/void), total, amount paid, outstanding balance, due date, and the order/customer it belongs to. Each result also includes an internal "id" and "orderId" — always render the invoice number as a markdown link to /sales/invoices/{id}, and if the merchant is discussing the related order, render its number as a markdown link to /sales/orders/{orderId}. Use this whenever a merchant wants to see, list, or filter actual invoices rather than just counts — e.g. "show me unpaid invoices", "list overdue invoices", "which invoices are still owed by customers". Optionally filter by status.',
        parameters: {
          type: 'object',
          properties: {
            status: {
              type: 'string',
              enum: ['draft', 'issued', 'partially_paid', 'paid', 'void'],
              description:
                'Filter to only invoices in this status. Omit to return invoices across all statuses.',
            },
            limit: {
              type: 'number',
              description: 'How many invoices to return. Default 10, max 50.',
            },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_fulfillment_stats',
        description:
          'Get average order fulfillment time and on-time shipping rate for a time range, compared to the previous period. Use for questions like "am I shipping orders on time" or "how fast am I fulfilling orders".',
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
        name: 'get_top_customers',
        description:
          'List the store\'s customers ranked by total LIFETIME (all-time) spend, highest first — it has no date range — each with their name, order count, and total spend. Use this ONLY for all-time questions about which customer(s) spend the most / have the highest lifetime value, e.g. "who is my highest spending customer", "who are my best customers". If the question names ANY period ("this month", "this year", "last week", "in March"), use run_report with report sales_by_customer and that period instead. Do NOT use get_new_vs_returning_customers for this — that tool only gives aggregate new-vs-returning totals, not a ranked list of individual customers.',
        parameters: {
          type: 'object',
          properties: {
            limit: {
              type: 'number',
              description:
                'How many top customers to return. Default 10, max 50. Use the number the merchant asked for (e.g. "top 5" → 5, "my highest spending customer" → 1).',
            },
            range: {
              type: 'string',
              enum: ['all_time', ...REPORT_RANGES],
              description:
                'The period to rank by: set it whenever the question names one ("this month" → this_month, "this year" → this_year). Omit or all_time for lifetime spend.',
            },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_new_vs_returning_customers',
        description:
          'Get a breakdown of new vs returning customers (counts and revenue from each) over a time range. Use for questions like "how many new customers did I get this month" or "are most of my sales from repeat customers".',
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
        description:
          'Get a breakdown of fulfilled orders by sales channel (e.g. online, POS, WhatsApp, Instagram) for a time range, with order counts and revenue per channel. Use for questions like "where are my orders coming from" or "how many orders came from Instagram".',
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
        description:
          'List recent abandoned carts (carts with items that were never checked out) — customer email, cart total, item count, and when it was abandoned. Use for questions like "how many abandoned carts do I have" or "show me recent abandoned carts".',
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
        description:
          'Get the store\'s loyalty/rewards program status (whether it\'s enabled and its point value settings) plus the top customers by loyalty points. Use for questions like "is my loyalty program active", "how does my loyalty program work", or "who are my top loyalty customers".',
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
        description:
          'List recent stock transfer requests between inventory locations, with their status (e.g. pending, in_transit, completed). Use for questions like "any pending stock transfers" or "what transfers are in progress".',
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
        description:
          'List recent marketing email campaigns with their status and performance stats: how many were sent, opened, clicked, and unsubscribes. Use for questions like "how are my campaigns performing", "how many people opened my last campaign", or "what campaigns have I sent".',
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
    howToGuideSchema(),
    {
      type: 'function',
      function: {
        name: 'generate_product_copy',
        description:
          "Write marketing copy for a product — description, details, how it feels and looks, and why you will love it. Use this when a merchant asks you to write, draft, improve or rewrite a product description or product page copy. Returns SUGGESTED text only; it does NOT save anything to the product. Always tell the merchant they need to paste it in and save it themselves on the product's edit page.",
        parameters: {
          type: 'object',
          properties: {
            name: {
              type: 'string',
              description:
                'The product name to write copy for, exactly as the merchant gave it.',
            },
            description: {
              type: 'string',
              description:
                'Any existing description or notes the merchant supplied, to build on. Omit if they gave none.',
            },
            categoryNames: {
              type: 'array',
              items: { type: 'string' },
              description:
                'Categories the product belongs to, if the merchant mentioned any.',
            },
          },
          required: ['name'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'generate_seo_content',
        description:
          "Write an SEO title and meta description for a product, category or blog post. Use this when a merchant asks for SEO copy, meta tags, or help ranking a page. Returns SUGGESTED text only; it does NOT save anything. Always tell the merchant to paste it into the page's SEO fields and save.",
        parameters: {
          type: 'object',
          properties: {
            entityType: {
              type: 'string',
              enum: ['product', 'category', 'blogPost'],
              description: 'What the SEO copy is for.',
            },
            name: {
              type: 'string',
              description:
                'Name of the product or category. Use for entityType product or category.',
            },
            description: {
              type: 'string',
              description: 'Existing description, if the merchant gave one.',
            },
            title: {
              type: 'string',
              description: 'Blog post title. Use for entityType blogPost.',
            },
            excerpt: {
              type: 'string',
              description: 'Blog post excerpt. Use for entityType blogPost.',
            },
          },
          required: ['entityType'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_products',
        description:
          "List or search the merchant's product catalogue. Use for questions about what products exist, how many, which are draft/active/archived, or to find a specific product by name. Returns product names, status, type and price — not full descriptions.",
        parameters: {
          type: 'object',
          properties: {
            search: {
              type: 'string',
              description: 'Filter by product name. Omit to list everything.',
            },
            status: {
              type: 'string',
              enum: ['active', 'draft', 'archived', 'all'],
              description: 'Product status filter. Defaults to all.',
            },
            limit: {
              type: 'number',
              description: 'Max products to return (default 20, max 50).',
            },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_product_status_counts',
        description:
          'Get how many products the merchant has, broken down by status (active, draft, archived). Use for "how many products do I have" questions instead of listing them all.',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_stock_by_sku',
        description:
          'Look up current stock levels per product/variant, searchable by product name, variant title or SKU. Use for "how much stock of X do I have", "what is the stock level for SKU Y", or to list stock at a location. This is the detailed per-SKU view; get_low_stock_items is the separate low-stock alert list.',
        parameters: {
          type: 'object',
          properties: {
            search: {
              type: 'string',
              description:
                'Product name, variant title or SKU to search for. Omit to list stock generally.',
            },
            limit: {
              type: 'number',
              description: 'Max rows to return (default 20, max 50).',
            },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_customer_store_credit',
        description:
          "Look up customers' store credit: money the store holds for a customer to spend on their next purchase (from returns, items dropped from paid orders, overpayments, or added by hand). Give a name, email or phone to see that customer's balance and latest changes; omit it to list who holds credit and the total the store owes in credit.",
        parameters: {
          type: 'object',
          properties: {
            customer: {
              type: 'string',
              description:
                'Customer name, email or phone to search for. Omit to list everyone holding credit.',
            },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_discount_codes',
        description:
          'List the discount and coupon codes for this store, including whether each is active. Use for questions about current discounts, promo codes or coupons.',
        parameters: {
          type: 'object',
          properties: {
            status: {
              type: 'string',
              enum: ['active', 'inactive'],
              description: 'Filter by whether the code is active.',
            },
            search: {
              type: 'string',
              description: 'Filter by code or name.',
            },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_shipping_options',
        description:
          "List the store's configured shipping zones, options and rates. Use for questions about delivery fees, shipping rates, or where the merchant ships to.",
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_tax_rates',
        description:
          "List the store's configured tax rates (including VAT). Use for questions about what tax is charged, tax rates, or VAT setup. This is the merchant's own tax configuration, not tax owed or filed.",
        parameters: {
          type: 'object',
          properties: {
            activeOnly: {
              type: 'boolean',
              description: 'Only return active tax rates.',
            },
          },
        },
      },
    },
    runReportSchema(),
    {
      type: 'function',
      function: {
        name: 'get_business_profile',
        description:
          'The merchant\'s own business: the company\'s name, legal name, country, VAT number, default currency, timezone, industry and size, and every store the company runs (name, currency, store email, whether it\'s active and takes bookings). Use for questions about the company or its stores, e.g. "what\'s my VAT number", "how many stores do we have", "what currency is the store in".',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_locations',
        description:
          'Every location of this store: shops, warehouses and the rest, each with its type, whether it\'s the default, whether online orders ship from it, whether it\'s active, and its address. Use for any question about the store\'s locations or branches, e.g. "what locations do we have", "where is our Abuja shop", "which location ships online orders".',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_team_members',
        description:
          'Everyone on the team: name, email, role (e.g. owner, manager, sales), whether they\'re active or removed, when they last logged in, the stores they can open and the locations they work at (their home location first). Use for questions about staff, roles or access, e.g. "who\'s on my team", "what role does Amaka have", "who works at the Lekki shop", "who are my managers".',
        parameters: { type: 'object', properties: {} },
      },
    },
    ...RECORD_TOOL_SCHEMAS,
  ];

@Injectable()
export class AssistantToolsService {
  constructor(
    private readonly commerceAnalytics: DashboardCommerceAnalyticsService,
    private readonly extendedAnalytics: DashboardExtendedAnalyticsService,
    private readonly inventoryStock: InventoryStockService,
    private readonly inventoryTransfers: InventoryTransfersService,
    private readonly billingSummary: BillingSummaryService,
    private readonly invoiceService: InvoiceService,
    private readonly abandonedCart: AbandonedCartService,
    private readonly loyalty: LoyaltyService,
    private readonly campaigns: CampaignService,
    private readonly adminCustomers: AdminCustomersService,
    private readonly productContent: ProductContentGenerationService,
    private readonly seoGeneration: SeoGenerationService,
    private readonly products: ProductsService,
    private readonly discountCodes: DiscountCodesService,
    private readonly shippingOptions: ShippingOptionsService,
    private readonly tax: TaxService,
    private readonly storeCredit: StoreCreditService,
    private readonly business: AssistantBusinessService,
    private readonly reportRunner: ReportRunnerService,
    private readonly subscriptions: CompanySubscriptionsService,
    private readonly records: AssistantRecordsService,
  ) {}

  // Mobile app callers get app-specific steps where they exist; web-only
  // flows come back flagged so the model says so plainly instead of
  // narrating dashboard clicks inside the app.
  private presentGuide(
    guide: (typeof HOW_TO_GUIDES)[number],
    channel: ToolScope['channel'],
  ) {
    if (channel === 'mobile') {
      if (guide.mobile?.available === false) {
        return {
          found: true,
          guide: guide.id,
          title: guide.title,
          route: guide.route,
          webOnly: true,
          // A guide's own app note names the real alternative (the till
          // also runs in the POS app); the default only knows the web.
          steps: [
            guide.mobile.gotchas ??
              `This is only available on the web admin dashboard (${guide.route}) — the mobile app doesn't have this flow. Tell the merchant to use the dashboard on a computer for this.`,
          ],
          gotchas: guide.mobile.gotchas ? null : guide.gotchas,
        };
      }
      if (guide.mobile?.steps) {
        return {
          found: true,
          guide: guide.id,
          title: guide.title,
          route: guide.route,
          steps: guide.mobile.steps,
          gotchas: guide.mobile.gotchas ?? guide.gotchas,
        };
      }
    }
    return {
      found: true,
      guide: guide.id,
      title: guide.title,
      route: guide.route,
      steps: guide.steps,
      gotchas: guide.gotchas,
    };
  }

  // The same plan rule as PlanGuard: a usable subscription, and the
  // feature on the plan (a trial gets everything).
  private async planAllows(
    companyId: string,
    feature: PlanFeatureKey,
  ): Promise<boolean> {
    const sub = await this.subscriptions.getWithPlan(companyId);
    if (!sub || !isSubscriptionUsable(sub)) return false;
    if (sub.status === 'trialing') return true;
    return planHasFeature(sub.plan?.name, feature);
  }

  private async runReport(args: Record<string, unknown>, scope: ToolScope) {
    const definition = findReport(String(args.report ?? ''));
    if (!definition || definition.available === false) {
      return { error: `There's no report called "${String(args.report)}".` };
    }
    if (!scope.permissions || !canRunReport(scope.permissions, definition)) {
      return { error: "This person's role doesn't include this report." };
    }
    if (!(await this.planAllows(scope.companyId, 'revenueReports'))) {
      return {
        error:
          'Reports are part of a higher plan than this store is on. The Reports page shows what each plan includes.',
        page: '/billing/plans',
      };
    }

    let from: string | undefined;
    let to: string | undefined;
    if (definition.kind === 'period') {
      const isDate = (v: unknown) =>
        typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v);
      try {
        const range =
          isDate(args.from) && isDate(args.to)
            ? resolveDateRange('custom', {
                from: String(args.from),
                to: String(args.to),
              })
            : resolveDateRange(
                REPORT_RANGES.includes(args.range as ReportDatePreset)
                  ? (args.range as ReportDatePreset)
                  : 'this_month',
              );
        from = range.from.toISOString();
        to = range.to.toISOString();
      } catch (err) {
        return { error: err instanceof Error ? err.message : 'Bad dates.' };
      }
    }

    // A location by name, for reports that filter by one.
    let locationId: string | undefined;
    let locationNote: string | undefined;
    if (args.location) {
      const name = String(args.location);
      if (!definition.filters?.includes('locationId')) {
        locationNote = `This report covers every location; it can't be filtered to ${name}.`;
      } else {
        locationId = await this.business.locationIdByName(
          scope.companyId,
          scope.storeId,
          name,
        );
        if (!locationId) {
          return { error: `This store has no location called "${name}".` };
        }
      }
    }

    const limit =
      typeof args.limit === 'number' && args.limit > 0
        ? Math.min(args.limit, REPORT_ROWS_MAX)
        : REPORT_ROWS_DEFAULT;

    const data = await this.reportRunner.data({
      companyId: scope.companyId,
      reportKey: definition.key,
      from,
      to,
      storeId: scope.storeId,
      locationId,
    });
    return {
      ...shapeReport(definition, data, limit),
      ...(locationNote ? { note: locationNote } : {}),
    };
  }

  private toRange(range?: string) {
    const preset = RANGE_PRESETS.includes(range as Preset)
      ? (range as Preset)
      : '7d';
    const { from, to } = resolvePreset(preset);
    return { from, to };
  }

  // The "Minor" suffix is NOT a reliable signal in this codebase — some
  // fields genuinely are minor-unit (kobo) values despite the name being
  // correct (grossSalesCards' grossSalesMinor, payments.amountMinor), while
  // others are mislabeled and already hold a real major-unit naira amount
  // (orders.total → recentOrders' totalMinor and cards' totalSalesMinor;
  // orderItems.lineTotal → topSellingProducts' revenueMinor). Each field is
  // normalized individually below to whatever is actually true for it, so
  // the model never has to guess and never sees a "Minor" name to trip over.
  private renameKey<T extends Record<string, unknown>>(
    obj: T,
    from: string,
    to: string,
  ): T {
    if (!(from in obj)) return obj;
    const { [from]: value, ...rest } = obj as Record<string, unknown>;
    return { ...rest, [to]: value } as T;
  }

  private divideAndRenameKey<T extends Record<string, unknown>>(
    obj: T,
    from: string,
    to: string,
  ): T {
    if (!(from in obj)) return obj;
    const { [from]: value, ...rest } = obj as Record<string, unknown>;
    // Postgres returns big sums as text ("84360000"); a number-only check
    // let those through undivided, so kobo showed as naira, 100x too big
    // (top customers, 2026-11-17).
    const amount =
      typeof value === 'string' &&
      value.trim() !== '' &&
      Number.isFinite(Number(value))
        ? Number(value)
        : value;
    return {
      ...rest,
      [to]: typeof amount === 'number' ? amount / 100 : amount,
    } as T;
  }

  // For rows coming from recentOrders/cards/topSellingProducts — these
  // "Minor" fields are mislabeled and already major-unit, so only rename.
  // Also strips imageUrl from any itemsPreview — Zuri only ever produces
  // text, so image URLs are pure wasted tokens/latency with zero payoff.
  private fixOrderAmountFields<T extends Record<string, unknown>>(
    row: T | null | undefined,
  ): T | null | undefined {
    if (row == null) return row;
    let out = row;
    out = this.renameKey(out, 'totalMinor', 'total');
    out = this.renameKey(out, 'totalSalesMinor', 'totalSales');
    out = this.renameKey(out, 'revenueMinor', 'revenue');

    const itemsPreview = out.itemsPreview as
      | Record<string, unknown>[]
      | undefined;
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

  // grossSalesCards()'s grossSalesMinor is a genuine minor-unit (kobo)
  // value (coalesce(subtotalMinor, subtotal*100)) — divide, don't just
  // rename. It also appears nested inside deltas.grossSalesMinor
  // ({current, previous, change, changePct}) — every numeric field in that
  // delta needs the same /100 treatment, not just the top-level value.
  private fixGrossSalesCard<T extends Record<string, unknown>>(
    row: T | null | undefined,
  ): T | null | undefined {
    if (row == null) return row;
    let out = this.divideAndRenameKey(row, 'grossSalesMinor', 'grossSales');

    const deltas = out.deltas as Record<string, unknown> | undefined;
    if (deltas && 'grossSalesMinor' in deltas) {
      const delta = deltas.grossSalesMinor as Record<string, unknown>;
      const fixedDelta = {
        ...delta,
        current:
          typeof delta.current === 'number'
            ? delta.current / 100
            : delta.current,
        previous:
          typeof delta.previous === 'number'
            ? delta.previous / 100
            : delta.previous,
        change:
          typeof delta.change === 'number' ? delta.change / 100 : delta.change,
      };
      const restDeltas = { ...deltas };
      delete restDeltas.grossSalesMinor;
      out = { ...out, deltas: { ...restDeltas, grossSales: fixedDelta } };
    }

    return out;
  }

  private normalizePayment(
    payment: Record<string, unknown> | null | undefined,
  ) {
    if (payment == null) return payment;
    const { amountMinor, ...rest } = payment;
    return {
      ...rest,
      ...(typeof rest.method === 'string'
        ? { method: paymentMethodLabel(rest.method) }
        : {}),
      amount: typeof amountMinor === 'number' ? amountMinor / 100 : amountMinor,
    };
  }

  async runTool(
    name: string,
    args: Record<string, unknown>,
    scope: ToolScope,
  ): Promise<unknown> {
    switch (name) {
      case 'get_store_overview': {
        const { from, to } = this.toRange(args.range as string);
        const overview = await this.commerceAnalytics.overview({
          companyId: scope.companyId,
          storeId: scope.storeId,
          from,
          to,
        });

        return {
          ...overview,
          grossCards: this.fixGrossSalesCard(
            overview.grossCards as unknown as Record<string, unknown>,
          ),
          recentOrders: (
            overview.recentOrders as Record<string, unknown>[]
          )?.map((o) => this.fixOrderAmountFields(o)),
          latestPayments: (
            overview.latestPayments as Record<string, unknown>[]
          )?.map((p) => this.normalizePayment(p)),
          topProducts: (overview.topProducts as Record<string, unknown>[])?.map(
            (p) => this.fixOrderAmountFields(p),
          ),
        };
      }

      case 'get_recent_orders': {
        const { from, to } = this.toRange(args.range as string);
        const limit =
          typeof args.limit === 'number' && args.limit > 0
            ? Math.min(args.limit, 50)
            : 10;
        const orders = await this.commerceAnalytics.recentOrders({
          companyId: scope.companyId,
          storeId: scope.storeId,
          from,
          to,
          limit,
        });

        const rows = (orders as unknown as Record<string, unknown>[]).map((o) =>
          this.fixOrderAmountFields(o),
        );
        if (rows.length > 0) return rows;
        // Nothing in that period: the nearest answer is the latest orders,
        // whenever they were ("my latest orders" came back empty on a
        // one-day range).
        const latest = await this.records.run('find_orders', { limit }, scope, {
          range: (preset) => this.toRange(preset),
          planAllows: (feature) => this.planAllows(scope.companyId, feature),
        });
        return {
          note: 'No orders in that period. These are the latest orders, from any date.',
          latest,
        };
      }

      case 'get_sales_summary': {
        const { from, to } = this.toRange(args.range as string);
        const cards = await this.commerceAnalytics.grossSalesCards({
          companyId: scope.companyId,
          storeId: scope.storeId,
          from,
          to,
        });

        return this.fixGrossSalesCard(
          cards as unknown as Record<string, unknown>,
        );
      }

      case 'get_low_stock_items': {
        return this.inventoryStock.getLowStockItems(
          scope.companyId,
          scope.storeId,
        );
      }

      case 'get_billing_summary': {
        return this.billingSummary.get(scope.companyId);
      }

      case 'get_recent_payments': {
        const { from, to } = this.toRange(args.range as string);
        const payments = await this.commerceAnalytics.latestPayments({
          companyId: scope.companyId,
          storeId: scope.storeId,
          from,
          to,
        });

        return (payments as unknown as Record<string, unknown>[]).map((p) =>
          this.normalizePayment(p),
        );
      }

      case 'get_invoice_status_summary': {
        const summary = await this.invoiceService.getInvoiceStatusSummary(
          scope.companyId,
          { storeId: scope.storeId },
        );

        const fixEntry = (entry: Record<string, unknown>) =>
          this.divideAndRenameKey(
            entry,
            'outstandingBalanceMinor',
            'outstandingBalance',
          );

        const byStatus: Record<string, unknown> = {};
        for (const [status, entry] of Object.entries(summary.byStatus)) {
          byStatus[status] = fixEntry(entry as Record<string, unknown>);
        }

        return {
          byStatus,
          unpaid: fixEntry(summary.unpaid as Record<string, unknown>),
        };
      }

      case 'get_invoices': {
        const limit =
          typeof args.limit === 'number' && args.limit > 0
            ? Math.min(args.limit, 50)
            : 10;

        const { rows } = await this.invoiceService.listInvoices(
          scope.companyId,
          {
            storeId: scope.storeId,
            status: args.status as string | undefined,
            limit,
            offset: 0,
          },
        );

        return rows.map((row) => {
          const r = row as unknown as Record<string, unknown>;
          const customerSnapshot = r.customerSnapshot as
            | Record<string, unknown>
            | null
            | undefined;
          const meta = r.meta as Record<string, unknown> | null | undefined;

          const raw: Record<string, unknown> = {
            id: r.id,
            invoiceNumber: r.number,
            status: r.status,
            orderId: r.orderId,
            orderNumber: meta?.orderNumber ?? null,
            customerName: customerSnapshot?.name ?? null,
            dueAt: r.dueAt,
            issuedAt: r.issuedAt,
            createdAt: r.createdAt,
            totalMinor: r.totalMinor,
            paidMinor: r.paidMinor,
            balanceMinor: r.balanceMinor,
          };

          let out = this.divideAndRenameKey(raw, 'totalMinor', 'total');
          out = this.divideAndRenameKey(out, 'paidMinor', 'paid');
          out = this.divideAndRenameKey(
            out,
            'balanceMinor',
            'outstandingBalance',
          );
          return out;
        });
      }

      case 'get_fulfillment_stats': {
        const { from, to } = this.toRange(args.range as string);
        return this.extendedAnalytics.fulfillmentStats({
          companyId: scope.companyId,
          storeId: scope.storeId,
          from,
          to,
        });
      }

      case 'get_top_customers': {
        const limit =
          typeof args.limit === 'number' && args.limit > 0
            ? Math.min(args.limit, 50)
            : 10;

        // A period ranks by what customers bought in it: the Sales by
        // Customer report, with its own permission and plan checks. If
        // those refuse, fall through to all-time and say so.
        let periodNote: string | undefined;
        if (args.range && args.range !== 'all_time') {
          const report = (await this.runReport(
            { report: 'sales_by_customer', range: args.range, limit },
            scope,
          )) as Record<string, unknown>;
          if (!report.error) return report;
          periodNote = `A ranking for that period isn't available to this person (${String(report.error)}); these are all-time figures.`;
        }

        const rows = await this.adminCustomers.getTopSpendingCustomers(
          scope.companyId,
          { storeId: scope.storeId, limit },
        );

        // Labelled, so the model can't present all-time spend as "this
        // month" when that's what was asked (it did, 2026-11-17).
        return {
          period: 'all_time',
          note:
            periodNote ??
            'Lifetime spend and orders since each customer joined. NOT a date range: if a period was asked for, say these are all-time figures.',
          // Ranking only: contact details invited the model to pad
          // answers with phone numbers and emails nobody asked for.
          customers: (rows as unknown as Record<string, unknown>[]).map(
            ({ billingEmail: _email, phone: _phone, ...ranked }) =>
              this.divideAndRenameKey(ranked, 'totalSpendMinor', 'totalSpend'),
          ),
        };
      }

      case 'get_new_vs_returning_customers': {
        const { from, to } = this.toRange(args.range as string);
        const rows = await this.extendedAnalytics.newVsReturning({
          companyId: scope.companyId,
          storeId: scope.storeId,
          from,
          to,
        });

        // newRevenue/returningRevenue are genuine minor-unit sums (summed
        // from orders.totalMinor) — divide, don't just rename.
        return (rows as unknown as Record<string, unknown>[]).map((row) => {
          let out = this.divideAndRenameKey(row, 'newRevenue', 'newRevenue');
          out = this.divideAndRenameKey(
            out,
            'returningRevenue',
            'returningRevenue',
          );
          return out;
        });
      }

      case 'get_orders_by_channel': {
        const { from, to } = this.toRange(args.range as string);
        const rows = await this.commerceAnalytics.ordersByChannelPie({
          companyId: scope.companyId,
          storeId: scope.storeId,
          from,
          to,
        });

        return (rows as unknown as Record<string, unknown>[]).map((row) =>
          this.divideAndRenameKey(row, 'revenueMinor', 'revenue'),
        );
      }

      case 'get_abandoned_carts': {
        const limit =
          typeof args.limit === 'number' && args.limit > 0
            ? Math.min(args.limit, 50)
            : 10;

        const carts = await this.abandonedCart.listAbandonedCarts(
          scope.companyId,
          { limit, offset: 0, storeId: scope.storeId },
        );

        // carts.total is already a real major-unit currency value (unlike
        // the *Minor fields elsewhere) — no conversion needed, just pass
        // through as-is per each tool's own actual data shape.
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
        return this.inventoryTransfers.listTransfers(
          scope.companyId,
          scope.storeId,
        );
      }

      case 'get_campaign_performance': {
        const limit =
          typeof args.limit === 'number' && args.limit > 0
            ? Math.min(args.limit, 50)
            : 10;

        const { rows } = await this.campaigns.list(scope.companyId, {
          storeId: scope.storeId,
          limit,
        });

        return rows;
      }

      case 'get_products': {
        const limit = Math.min(Number(args.limit) || 20, 50);
        const status =
          args.status === 'active' ||
          args.status === 'draft' ||
          args.status === 'archived'
            ? args.status
            : 'all';

        const rows = await this.products.listProductsAdmin(scope.companyId, {
          storeId: scope.storeId,
          search: args.search ? String(args.search) : undefined,
          status,
          limit,
        });

        return rows;
      }

      case 'get_product_status_counts': {
        return this.products.getStatusCounts(scope.companyId, {
          storeId: scope.storeId,
        });
      }

      case 'get_stock_by_sku': {
        const limit = Math.min(Number(args.limit) || 20, 50);
        return this.inventoryStock.getInventoryOverview(scope.companyId, {
          storeId: scope.storeId,
          search: args.search ? String(args.search) : undefined,
          limit,
        });
      }

      case 'run_report':
        return this.runReport(args, scope);

      case 'get_business_profile':
        return this.business.businessProfile(scope.companyId);

      case 'get_locations':
        return this.business.locations(scope.companyId, scope.storeId);

      case 'get_team_members':
        return this.business.teamMembers(scope.companyId);

      case 'get_customer_store_credit': {
        return this.storeCredit.lookup(
          scope.companyId,
          scope.storeId,
          args.customer ? String(args.customer) : null,
          args.customer ? 5 : 10,
        );
      }

      case 'get_discount_codes': {
        return this.discountCodes.list(scope.companyId, scope.storeId, {
          status:
            args.status === 'active' || args.status === 'inactive'
              ? args.status
              : undefined,
          search: args.search ? String(args.search) : undefined,
        });
      }

      case 'get_shipping_options': {
        return this.shippingOptions.list(scope.companyId, scope.storeId);
      }

      case 'get_tax_rates': {
        return this.tax.list(scope.companyId, {
          active: args.activeOnly === true ? true : undefined,
          storeId: scope.storeId,
        });
      }

      case 'generate_product_copy': {
        const name = String(args.name ?? '').trim();
        if (!name) {
          return {
            error:
              'A product name is required to write copy. Ask the merchant which product this is for.',
          };
        }

        const generated = await this.productContent.generate({
          storeId: scope.storeId,
          name,
          description: args.description ? String(args.description) : undefined,
          categoryNames: Array.isArray(args.categoryNames)
            ? args.categoryNames.map((c) => String(c))
            : undefined,
        });

        // Flagged as a suggestion so the model never implies it saved
        // anything — these generators return text and write nothing.
        return {
          suggestion: true,
          savedToProduct: false,
          ...generated,
        };
      }

      case 'generate_seo_content': {
        const entityType = String(args.entityType ?? '');
        if (
          entityType !== 'product' &&
          entityType !== 'category' &&
          entityType !== 'blogPost'
        ) {
          return {
            error:
              'entityType must be one of product, category or blogPost. Ask the merchant what the SEO copy is for.',
          };
        }

        const generated = await this.seoGeneration.generate({
          entityType,
          storeId: scope.storeId,
          name: args.name ? String(args.name) : undefined,
          description: args.description ? String(args.description) : undefined,
          title: args.title ? String(args.title) : undefined,
          excerpt: args.excerpt ? String(args.excerpt) : undefined,
        });

        return {
          suggestion: true,
          savedToPage: false,
          ...generated,
        };
      }

      case 'get_how_to_guide': {
        const byId = HOW_TO_GUIDES.find((g) => g.id === args.guide);
        if (byId) return this.presentGuide(byId, scope.channel);

        const STOPWORDS = new Set([
          'a',
          'an',
          'the',
          'to',
          'do',
          'i',
          'how',
          'can',
          'for',
          'my',
          'of',
          'on',
          'in',
          'is',
          'up',
          'and',
        ]);
        // Action words that describe WHAT a merchant wants to do, not WHICH
        // feature they mean. Kept out of the stopword list because they are
        // still useful signal when the nouns already agree ("cancel order"
        // vs "dispatch order") — they just can't carry a match on their own.
        const VERBS = new Set([
          'add',
          'set',
          'new',
          'create',
          'make',
          'edit',
          'change',
          'update',
          'delete',
          'remove',
          'cancel',
          'view',
          'see',
          'get',
          'find',
          'manage',
          'send',
          'start',
          'upload',
          'connect',
          'setup',
          'configure',
          'enable',
          'disable',
          'turn',
        ]);
        // Crude singular-ising so "inventories"/"inventory",
        // "products"/"product", "zones"/"zone" all collapse to one form —
        // without it a merchant asking about "inventories" matches no
        // keyword at all, even though a guide for it exists.
        const stem = (w: string) => {
          if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
          if (w.length > 3 && w.endsWith('es') && !w.endsWith('ses')) {
            return w.slice(0, -2);
          }
          if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) {
            return w.slice(0, -1);
          }
          return w;
        };
        const tokenize = (s: string) =>
          new Set(
            s
              .toLowerCase()
              .split(/[^a-z0-9]+/)
              .filter((w) => w.length > 1 && !STOPWORDS.has(w))
              .map(stem),
          );

        // An unknown id still says what the model was after.
        const rawGuide = args.guide === 'none' ? '' : String(args.guide ?? '');
        const topic = String(args.topic ?? rawGuide)
          .replace(/_/g, ' ')
          .trim();
        if (!topic) return { found: false };

        // A topic that spells out a guide's id ("store credit add") is that
        // guide, before any keyword scoring.
        const asId = topic.toLowerCase().replace(/[^a-z0-9]+/g, '_');
        const spelled = HOW_TO_GUIDES.find((g) => g.id === asId);
        if (spelled) return this.presentGuide(spelled, scope.channel);

        const topicWords = tokenize(topic);
        const topicLower = topic.toLowerCase();
        if (topicWords.size === 0) return { found: false };

        let best: (typeof HOW_TO_GUIDES)[number] | null = null;
        let bestScore = 0;

        for (const guide of HOW_TO_GUIDES) {
          const haystacks = [guide.title, ...guide.keywords];
          let score = 0;

          for (const h of haystacks) {
            const hLower = h.toLowerCase();
            const hWords = tokenize(h);
            if (hWords.size === 0) continue;

            // Guards, applied to EVERY scoring tier below rather than only
            // to word overlap — a candidate that fails them is about a
            // different task, however much raw text it happens to share.
            const hSubjects = new Set([...hWords].filter((w) => !VERBS.has(w)));
            const topicSubjects = new Set(
              [...topicWords].filter((w) => !VERBS.has(w)),
            );
            if (hSubjects.size > 0 && topicSubjects.size > 0) {
              // A phrase is identified by its NOUNS, not its verb. "edit a
              // product" and "edit review" share only the verb, and matching
              // on that alone is how a merchant asking to edit a product got
              // handed the review-moderation guide.
              let subjectOverlap = 0;
              for (const w of hSubjects) {
                if (topicSubjects.has(w)) subjectOverlap++;
              }
              if (subjectOverlap === 0) continue;
            }

            const hVerbs = new Set([...hWords].filter((w) => VERBS.has(w)));
            const topicVerbs = new Set(
              [...topicWords].filter((w) => VERBS.has(w)),
            );
            if (hVerbs.size > 0 && topicVerbs.size > 0) {
              // Nouns agreeing is not enough when the VERBS disagree.
              // "delete a product" and "add product" share the subject but
              // describe opposite actions, and handing over the add-product
              // steps is a confidently wrong answer.
              let verbOverlap = 0;
              for (const w of hVerbs) if (topicVerbs.has(w)) verbOverlap++;
              if (verbOverlap === 0) continue;
            }

            // Tiers, all on one 0..200 scale so they are comparable.
            if (topicLower === hLower) {
              score = Math.max(score, 200);
              continue;
            }

            // Containment is asymmetric. A keyword contained in the topic
            // ("payment link" inside "how do I send a payment link") means
            // the guide covers what was asked. The reverse — the topic
            // sitting inside a LONGER keyword — means the guide is about
            // something more specific: "create a product" is a substring of
            // "Create a product bundle". Either way it is scored by how much
            // of the longer string the match explains, never by raw length,
            // which is what let that bundle title outrank add_product's own
            // exact "create product" keyword.
            if (topicLower.includes(hLower)) {
              score = Math.max(score, 60 * (hLower.length / topicLower.length));
              continue;
            }
            if (hLower.includes(topicLower)) {
              score = Math.max(score, 60 * (topicLower.length / hLower.length));
              continue;
            }

            let overlap = 0;
            for (const w of hWords) if (topicWords.has(w)) overlap++;
            if (overlap === 0) continue;

            // Scored against BOTH sides. One-sided scoring is what let
            // "change my password" match "Adjust or correct stock quantity":
            // a single shared word covering most of a short keyword looked
            // like a strong hit while explaining almost nothing of the ask.
            // Matching every word of a keyword ("create product") must also
            // beat merely being a substring of a longer, more specific title.
            const coverageOfKeyword = overlap / hWords.size;
            const coverageOfTopic = overlap / topicWords.size;
            score = Math.max(score, coverageOfKeyword * coverageOfTopic * 100);
          }

          if (score > bestScore) {
            bestScore = score;
            best = guide;
          }
        }

        // A partial word-overlap hit must explain a real share of BOTH the
        // topic and the keyword to count. Returning the steps for the wrong
        // task is worse for a merchant than admitting there's no guide, so
        // this floor deliberately errs toward found: false.
        if (bestScore < 25) best = null;

        if (!best) return { found: false };

        return this.presentGuide(best, scope.channel);
      }

      default:
        if (this.records.handles(name)) {
          return this.records.run(name, args, scope, {
            range: (preset) => this.toRange(preset),
            planAllows: (feature) => this.planAllows(scope.companyId, feature),
          });
        }
        return { error: `Unknown tool: ${name}` };
    }
  }
}
