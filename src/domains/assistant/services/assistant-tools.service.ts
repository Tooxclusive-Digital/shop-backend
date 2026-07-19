import { Injectable } from '@nestjs/common';
import type OpenAI from 'openai';
import { resolvePreset, Preset } from 'src/common/utils/resolve-preset';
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
import { HOW_TO_GUIDES } from '../data/how-to-guides';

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
          'List recent individual orders with their order number, status, total, and date. Each result also includes an internal "id" — always render the order number as a markdown link to /sales/orders/{id}, e.g. [ORD-000097](/sales/orders/<id>), never print the bare order number or the raw id. Use this for any question asking to list, show, or describe specific orders — e.g. "give me a list of my last 3 orders", "what was my last order", "show me pending orders". Always use this tool (not get_store_overview) when the merchant wants to see actual order-by-order detail rather than a summary.',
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
          'Get a full breakdown of customer-facing sales invoices by status — draft, issued, partially_paid, paid, void — each with a count and outstanding balance, plus a ready-made "unpaid" rollup (issued + partially_paid combined). Use for ANY question about invoice counts or amounts by status, e.g. "how many invoices are unpaid", "how many invoices are paid", "how many draft invoices do I have", "how much do customers owe me". This gives the AGGREGATE breakdown only — use get_invoices instead when the merchant wants to see or list the actual individual invoices (e.g. "show me my unpaid invoices", "list draft invoices"). This is about customer-facing sales invoices, NOT the merchant\'s own platform subscription billing — use get_billing_summary for that instead.',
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
          'List the store\'s customers ranked by total lifetime spend, highest first — each with their name, order count, and total spend. Use this for ANY question about which customer(s) spend the most / have the highest lifetime value / are the biggest buyers, e.g. "who is my highest spending customer", "top 5 customers by spend", "who are my best customers". Do NOT use get_new_vs_returning_customers for this — that tool only gives aggregate new-vs-returning totals, not a ranked list of individual customers.',
        parameters: {
          type: 'object',
          properties: {
            limit: {
              type: 'number',
              description:
                'How many top customers to return. Default 10, max 50. Use the number the merchant asked for (e.g. "top 5" → 5, "my highest spending customer" → 1).',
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
    {
      type: 'function',
      function: {
        name: 'get_how_to_guide',
        description:
          'Get verified, step-by-step instructions for how to do something in the admin dashboard — e.g. "how do I start an email campaign", "how do I add a product", "how do I invite a team member", "how do I set up shipping", "how do I create a manual order", "how do I set up a payment method", "how do I set up loyalty", "how do I set up a pickup location", "how do I issue an invoice", "how do I connect Google Analytics". ALWAYS use this tool for "how do I / how to / how can I" questions about doing something in the dashboard — never invent steps from general knowledge, since this platform\'s actual UI may differ from what you\'d guess. If no matching guide is found, say so plainly and point to the closest relevant admin page from the page reference instead of guessing steps.',
        parameters: {
          type: 'object',
          properties: {
            topic: {
              type: 'string',
              description:
                'A short free-text description of what the merchant wants to do, e.g. "email campaign", "add a product", "invite team member", "shipping zones", "payment method", "loyalty program", "manual order", "pickup location", "issue invoice", "google analytics", "discount code".',
            },
          },
          required: ['topic'],
        },
      },
    },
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
  ) {}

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
    return {
      ...rest,
      [to]: typeof value === 'number' ? value / 100 : value,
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

        return (orders as unknown as Record<string, unknown>[]).map((o) =>
          this.fixOrderAmountFields(o),
        );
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

        const rows = await this.adminCustomers.getTopSpendingCustomers(
          scope.companyId,
          { storeId: scope.storeId, limit },
        );

        return (rows as unknown as Record<string, unknown>[]).map((row) =>
          this.divideAndRenameKey(row, 'totalSpendMinor', 'totalSpend'),
        );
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

      case 'get_how_to_guide': {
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
          'new',
          'add',
          'set',
          'and',
        ]);
        const tokenize = (s: string) =>
          new Set(
            s
              .toLowerCase()
              .split(/[^a-z0-9]+/)
              .filter((w) => w.length > 1 && !STOPWORDS.has(w)),
          );

        const topic = String(args.topic ?? '').trim();
        if (!topic) return { found: false };

        const topicWords = tokenize(topic);
        const topicLower = topic.toLowerCase();

        let best: (typeof HOW_TO_GUIDES)[number] | null = null;
        let bestScore = 0;

        for (const guide of HOW_TO_GUIDES) {
          const haystacks = [guide.title, ...guide.keywords];
          let score = 0;

          for (const h of haystacks) {
            const hLower = h.toLowerCase();
            // Whole-phrase substring match (either direction) is the
            // strongest signal — e.g. topic "loyalty program" vs keyword
            // "loyalty program".
            if (topicLower.includes(hLower) || hLower.includes(topicLower)) {
              score = Math.max(score, hLower.length * 10);
              continue;
            }
            // Otherwise fall back to word overlap, so phrasing like "start
            // an order" still matches a "manual order" keyword/title even
            // though neither is a substring of the other.
            const hWords = tokenize(h);
            let overlap = 0;
            for (const w of hWords) if (topicWords.has(w)) overlap++;
            if (overlap > 0 && hWords.size > 0) {
              score = Math.max(score, (overlap / hWords.size) * 5);
            }
          }

          if (score > bestScore) {
            bestScore = score;
            best = guide;
          }
        }

        // Require at least one real word-overlap hit — otherwise an
        // unrelated topic could still get a nonzero score from stray
        // short-string containment and return a misleading guide.
        if (bestScore < 1) best = null;

        if (!best) return { found: false };

        // Mobile app callers get app-specific steps where they exist;
        // web-only flows come back flagged so the model says so plainly
        // instead of narrating dashboard clicks inside the app.
        if (scope.channel === 'mobile') {
          if (best.mobile?.available === false) {
            return {
              found: true,
              title: best.title,
              route: best.route,
              webOnly: true,
              steps: [
                `This is only available on the web admin dashboard (${best.route}) — the mobile app doesn't have this flow. Tell the merchant to use the dashboard on a computer for this.`,
              ],
              gotchas: best.gotchas,
            };
          }
          if (best.mobile?.steps) {
            return {
              found: true,
              title: best.title,
              route: best.route,
              steps: best.mobile.steps,
              gotchas: best.mobile.gotchas ?? best.gotchas,
            };
          }
        }

        return {
          found: true,
          title: best.title,
          route: best.route,
          steps: best.steps,
          gotchas: best.gotchas,
        };
      }

      default:
        return { error: `Unknown tool: ${name}` };
    }
  }
}
